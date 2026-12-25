//! Creating the download manager, reading and writing its saved list, its settings and its HTTP clients.

use super::*;

impl Downloads {
    pub fn new(
        handle: Handle,
        session: Arc<Session>,
        session_dir: &Path,
        default_dir: &Path,
        proxy: Option<String>,
        blocked: Vec<String>,
    ) -> Arc<Self> {
        Self::build(handle, Some(session), session_dir, default_dir, proxy, blocked)
    }

    pub(super) fn build(
        handle: Handle,
        session: Option<Arc<Session>>,
        session_dir: &Path,
        default_dir: &Path,
        proxy: Option<String>,
        blocked: Vec<String>,
    ) -> Arc<Self> {
        let me = Arc::new(Downloads {
            handle,
            session,
            session_dir: session_dir.to_path_buf(),
            default_dir: default_dir.to_path_buf(),
            inner: Mutex::new(Inner::default()),
            blocked: Mutex::new(download_tags(&blocked)),
            proxy: Mutex::new(proxy),
            clients: Mutex::new(HashMap::new()),
            counter: AtomicU64::new(1),
            max_active: AtomicU32::new(DEFAULT_MAX_ACTIVE_DOWNLOADS),
            start_lock: Mutex::new(()),
            metered: AtomicBool::new(false),
            last_save: Mutex::new(Instant::now()),
            sort_config: Mutex::new(crate::config::SortByTypeConfig::default()),
            #[cfg(test)]
            boost_test: AtomicBool::new(false),
            #[cfg(test)]
            space_test: Mutex::new(None),
            admission: Mutex::new(()),
            // Unknown until Kotlin's first figure. Unit tests have no Kotlin to send one, so they start as not staging.
            target_free: std::sync::atomic::AtomicI64::new(if cfg!(test) { TARGET_NOT_STAGING } else { TARGET_UNKNOWN }),
            torrent_writers: std::sync::OnceLock::new(),
            retrying: Mutex::new(std::collections::HashSet::new()),
        });
        me.restore();
        me
    }

    fn store_path(&self) -> PathBuf {
        self.session_dir.join(STORE_FILE)
    }

    /// Loads the list entry by entry. Every download that was working goes back in the queue.
    /// A download that needs a login that was never saved waits for a new link. When anything is unreadable the
    /// original file is kept as `maglev-downloads.corrupt-<time>.json` before the list is rewritten.
    fn restore(&self) {
        let bytes = match std::fs::read(self.store_path()) {
            Ok(b) => b,
            Err(_) => return,
        };
        let parsed = parse_store(&bytes);
        if parsed.unreadable || parsed.skipped > 0 {
            warn!(
                "the downloads list has {} unreadable entries{}; keeping a copy",
                parsed.skipped,
                if parsed.unreadable { " (the whole file)" } else { "" }
            );
            let backup = self.session_dir.join(corrupt_backup_name(now_secs()));
            if parsed.unreadable {
                // Moved, not copied: the next start finds no file, so the backup happens once.
                if std::fs::rename(self.store_path(), &backup).is_err() {
                    if let Err(e) = std::fs::write(&backup, &bytes) {
                        warn!("could not keep a copy of the downloads list: {e}");
                    }
                    let _ = std::fs::remove_file(self.store_path());
                }
            } else if let Err(e) = std::fs::write(&backup, &bytes) {
                warn!("could not keep a copy of the downloads list: {e}");
            }
            self.prune_backups();
        }
        if parsed.unreadable {
            return;
        }
        let mut inner = self.inner.lock();
        for mut rec in parsed.records {
            let (next, _) = step(rec.state, Event::Restore);
            rec.state = next;
            // Seen unfinished now: a later finish is a real edge. A finished record from before 0.26 stays at 0.
            rec.timing.observe_finished(rec.state == State::Finished, 0);
            // A download that was verifying has all its bytes; the first request answers 416 and finishes it.
            // A stream whose parts are all in waits for the join (`mux_needed`); it keeps `verifying`.
            if rec.state == State::Verifying && !rec.mux_needed {
                rec.state = State::Queued;
            }
            // Added with `paused: true` and never ran: it comes back paused, not queued.
            if rec.start_paused {
                let (st, _) = step(rec.state, Event::RestoreStartPaused);
                if st != rec.state {
                    rec.state = st;
                    rec.paused_tag = Some("user".to_string());
                }
                rec.start_paused = false;
            }
            // Older builds saved the query of the final link.
            rec.final_url = rec.final_url.as_deref().map(safe_url);
            // What is on disk is the truth for how much we hold.
            if let Some(sc) = Sidecar::load(&sidecar_path(Path::new(&rec.folder), &rec.name)) {
                if rec.state != State::Finished {
                    rec.held = if sc.stream.is_some() { sc.stream_held() } else { sc.held() };
                }
            }
            // The password, cookie or signed query lived in memory only: ask for the link again. A join that has all its
            // parts on disk (`mux_needed` in `verifying`) fetches nothing more, so it never needs one; a joined pair
            // still downloading does, like any other link (a video-site read's pair waits as `LINK_EXPIRED`).
            // A download already waiting as an expired link (a resume got a web page back) keeps that error: the
            // link is what failed, not a sign in the restart lost.
            let expired = rec.state == State::NeedsLink && rec.error.as_ref().is_some_and(|e| e.code == "LINK_EXPIRED");
            if rec.needs_login && !expired && !(rec.mux_needed && rec.state == State::Verifying) {
                let (st, _) = step(rec.state, Event::SecretsLost);
                if st == State::NeedsLink {
                    if rec.secret_link && rec.state == State::Paused(PauseReason::User) {
                        rec.resume_paused = true;
                    }
                    rec.state = st;
                    rec.paused_tag = None;
                    rec.status = None;
                    rec.error = Some(needs_link_info(None, true, false, rec.from_read, false));
                }
            }
            inner.live.insert(rec.id.clone(), Live::default());
            inner.records.insert(rec.id.clone(), rec);
        }
        drop(inner);
        self.save();
    }

    /// Keeps the newest 3 `maglev-downloads.corrupt-*` copies.
    fn prune_backups(&self) {
        let Ok(dir) = std::fs::read_dir(&self.session_dir) else { return };
        let names: Vec<String> = dir.filter_map(|e| e.ok()).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        for old in backups_to_delete(&names, 3) {
            let _ = std::fs::remove_file(self.session_dir.join(old));
        }
    }

    /// `false` when the list could not be written.
    pub(super) fn save(&self) -> bool {
        // One save at a time, snapshot and write together: two saves racing would let an older list land after a newer
        // one, and a removed download would come back after a restart.
        static SAVE_LOCK: Mutex<()> = Mutex::new(());
        let _one_at_a_time = SAVE_LOCK.lock();
        *self.last_save.lock() = Instant::now();
        let file = StoreFile {
            version: 1,
            downloads: self.inner.lock().records.values().map(persisted).collect(),
        };
        match serde_json::to_vec(&file) {
            Ok(bytes) => match write_atomic(&self.store_path(), &bytes) {
                Ok(()) => true,
                Err(e) => {
                    warn!("could not save the downloads list: {e}");
                    false
                }
            },
            Err(e) => {
                warn!("could not encode the downloads list: {e}");
                false
            }
        }
    }

    /// The cap on working link downloads (`max_active_downloads`, 0 = no limit). Raising it starts waiting downloads;
    /// lowering it never stops a working one.
    pub fn set_max_active(self: &Arc<Self>, max: u32) {
        self.max_active.store(max, Ordering::Relaxed);
        self.pump();
    }

    /// The session-wide download limit shared with torrents, if one is set.
    pub(super) fn global_down_bps(&self) -> Option<NonZeroU32> {
        self.session.as_ref().and_then(|s| s.ratelimits.get_download_bps())
    }

    pub(super) fn has_free_slot(&self, inner: &Inner) -> bool {
        slot_free(Self::active_count(inner), self.max_active.load(Ordering::Relaxed))
    }

    pub fn set_proxy(&self, proxy: Option<String>) {
        *self.proxy.lock() = proxy;
    }

    pub fn set_sort_config(&self, cfg: crate::config::SortByTypeConfig) {
        *self.sort_config.lock() = cfg;
    }

    pub(super) fn resolve_sort_folder_name(
        &self,
        frozen: Option<&crate::config::SortByTypeFolders>,
        category: Option<&str>,
        name: Option<&str>,
        content_type: Option<&str>,
        extract_audio: bool,
        is_live_recording: bool,
        is_stream: bool,
    ) -> Option<String> {
        let cfg = match frozen {
            Some(f) => crate::config::SortByTypeConfig { folders: f.clone(), ..self.sort_config.lock().clone() },
            None => self.sort_config.lock().clone(),
        };
        if is_live_recording {
            return Some(cfg.folders.folder_for(crate::sort::Category::Livestream).to_string());
        }
        if let Some(raw) = category.map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(cat) = crate::sort::Category::from_id(raw) {
                return Some(cfg.folders.folder_for(cat).to_string());
            }
            let c = crate::config::clean_folder_name(raw);
            if !c.is_empty() {
                return Some(c);
            }
        }
        if extract_audio {
            return Some(cfg.folders.folder_for(crate::sort::Category::Music).to_string());
        }
        if is_stream {
            return Some(cfg.folders.folder_for(crate::sort::Category::Videos).to_string());
        }
        if name.is_some() || content_type.is_some() {
            let cat = crate::sort::category(name.unwrap_or(""), content_type);
            return Some(cfg.folders.folder_for(cat).to_string());
        }
        None
    }
}

impl Downloads {
    /// The client for a link: its scope comes from the typed host, `allow_lan` and the pinned addresses.
    pub(super) fn client_for(&self, url: &str, allow_lan: bool, pinned: &[String]) -> Result<Client, EngineError> {
        let scope = LanScope::for_host(&host_of(url), allow_lan, pinned);
        let proxy = self.proxy.lock().clone();
        self.cached_client(proxy, scope, true)
    }

    /// The relay and the user's proxy are never the same address (Boost is off while a proxy is set), so one cache holds both.
    fn cached_client(&self, proxy: Option<String>, scope: LanScope, loopback_direct: bool) -> Result<Client, EngineError> {
        let mut clients = self.clients.lock();
        if let Some(c) = clients.get(&(proxy.clone(), scope.clone())) {
            return Ok(c.clone());
        }
        let c = build_client_with(proxy.as_deref(), scope.clone(), loopback_direct).map_err(|e| {
            warn!("download client failed: {e}");
            EngineError::new(ErrorCode::Network, "The download client couldn't start. Check the proxy address.")
        })?;
        if clients.len() >= 16 {
            clients.clear();
        }
        clients.insert((proxy, scope), c.clone());
        Ok(c)
    }

    /// The client whose connections leave over mobile data (Boost): the same scope as the download's own client, but
    /// through the local relay. `None` when Boost may not help this download, or the relay can't start.
    pub(super) fn boost_client(&self, id: &str) -> Option<Client> {
        if !self.boost_eligible(id) {
            return None;
        }
        let relay = boost::relay_url(&self.handle, boost::RelayUse::Downloads)?;
        let (url, allow, pinned) = self.update(id, |r, _| (r.url.clone(), r.allow_lan, r.lan_pinned.clone()))?;
        let scope = LanScope::for_host(&host_of(&url), allow, &pinned);
        self.cached_client(Some(relay), scope, false).ok()
    }

    /// Whether Boost may fetch parts of this download over mobile data. Decided once per run.
    fn boost_eligible(&self, id: &str) -> bool {
        #[cfg(test)]
        if !self.boost_test.load(Ordering::Relaxed) {
            return false;
        }
        // A user proxy is for direct connections; mobile data would go around it.
        if !boost::enabled() || self.proxy.lock().is_some() {
            return false;
        }
        self.update(id, |r, live| !r.boost_off && !boost_skips(r, live)).unwrap_or(false)
    }

    /// A client for a link typed in the add sheet (or pasted again), with the host pinned when `allow_lan` is set.
    pub(super) async fn scoped_client(&self, url: &str, allow_lan: bool) -> Result<(Client, Vec<String>), EngineError> {
        let host = host_of(url);
        let pinned = if allow_lan && !is_lan_host(&host) { resolve_ips(&host).await? } else { Vec::new() };
        Ok((self.client_for(url, allow_lan, &pinned)?, pinned))
    }

    /// Is this download waiting for a new link? The engine uses it to turn a pasted duplicate into a refresh.
    /// What a debrid job needs to know about the download it started: `None` when the user removed it.
    pub fn child_state(&self, id: &str) -> Option<State> {
        self.state_of(id)
    }

    /// A secret-link (debrid) download that ended on a bad status (404, 410, ...) waits for a fresh link instead of
    /// staying failed. The part file, the size and the validator stay, so `refresh_url` resumes from the same byte.
    /// Returns false for any other download or state.
    pub fn expire_link(self: &Arc<Self>, id: &str) -> bool {
        let ok = self
            .update(id, |r, _| r.secret_link && r.state == State::Error(DlError::HttpStatus))
            .unwrap_or(false);
        if ok {
            self.dispatch(id, Event::LinkDied);
        }
        ok
    }

    pub fn is_needs_link(&self, id: &str) -> bool {
        self.state_of(id) == Some(State::NeedsLink)
    }

    /// The client of a stored download.
    pub(super) fn client_for_id(&self, id: &str) -> Result<Client, EngineError> {
        let (url, allow, pinned) = self
            .update(id, |r, _| (r.url.clone(), r.allow_lan, r.lan_pinned.clone()))
            .ok_or_else(EngineError::not_found)?;
        self.client_for(&url, allow, &pinned)
    }

    /// Resolves the typed host once and keeps its addresses with the download. Later lookups of that
    /// host may only return these. Nothing to do when it is already pinned.
    pub(super) async fn pin_lan_host(&self, id: &str) -> Result<(), EngineError> {
        let (url, allow, pinned) = self
            .update(id, |r, _| (r.url.clone(), r.allow_lan, r.lan_pinned.clone()))
            .ok_or_else(EngineError::not_found)?;
        if !allow || !pinned.is_empty() {
            return Ok(());
        }
        let ips = resolve_ips(&host_of(&url)).await?;
        self.update(id, |r, _| r.lan_pinned = ips);
        self.save();
        Ok(())
    }

    /// The user allows the typed host of a download that failed with `LAN_ADDRESS`. The caller retries afterwards.
    pub async fn allow_lan_host(self: &Arc<Self>, id: &str) -> Result<(), EngineError> {
        let s = self.state_of(id).ok_or_else(EngineError::not_found)?;
        if s != State::Error(DlError::LanAddress) {
            return Err(EngineError::new(ErrorCode::InvalidState, "This download doesn't need that"));
        }
        self.update(id, |r, _| {
            r.allow_lan = true;
            r.lan_pinned.clear();
        });
        self.pin_lan_host(id).await
    }

    pub(super) fn new_id(&self, inner: &Inner) -> String {
        loop {
            let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(1);
            let n = nanos
                .wrapping_mul(6364136223846793005)
                .wrapping_add(self.counter.fetch_add(1, Ordering::Relaxed));
            let id = format!("dl_{:012x}", n & 0xffff_ffff_ffff);
            if !inner.records.contains_key(&id) {
                return id;
            }
        }
    }
}
