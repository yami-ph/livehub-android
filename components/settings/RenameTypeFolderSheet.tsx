import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  DEFAULT_SORT_FOLDERS,
  type SortByTypeFolders,
  type SortCategoryId,
  validateSortFolderRename,
} from 'maglev-engine';
import { sortByTypeCopy as copy } from '../../constants/copy';
import { spacing } from '../../constants/theme';
import { Button, Sheet, TextField } from '../ui';
import type { TextFieldRef } from '../ui/TextField';

export interface RenameTypeFolderSheetProps {
  visible: boolean;
  categoryId: SortCategoryId | null;
  folders: SortByTypeFolders;
  onClose: () => void;
  onSave: (id: SortCategoryId, name: string) => void;
}

/** Sheet to rename one Sort-by-type folder, checking non-empty and uniqueness across all eight. */
export function RenameTypeFolderSheet({
  visible,
  categoryId,
  folders,
  onClose,
  onSave,
}: RenameTypeFolderSheetProps) {
  const id: SortCategoryId = categoryId ?? 'videos';
  const currentName = folders[id];
  const defaultName = DEFAULT_SORT_FOLDERS[id];

  const [text, setText] = useState(currentName);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (visible && categoryId) {
      setText(folders[categoryId]);
      setTouched(false);
    }
  }, [visible, categoryId, folders]);

  const fieldRef = useRef<TextFieldRef>(null);
  useEffect(() => {
    if (!visible) fieldRef.current?.blur();
  }, [visible]);
  const focusField = useCallback(() => fieldRef.current?.focus(), []);

  const validation = useMemo(() => validateSortFolderRename(id, text, folders), [id, text, folders]);
  const errorText = useMemo(() => {
    if (!touched || validation.ok) return undefined;
    if (validation.reason === 'empty') return copy.renameSheet.emptyError;
    return copy.renameSheet.takenError(validation.takenName);
  }, [touched, validation]);

  const submit = () => {
    setTouched(true);
    if (!validation.ok || !categoryId) return;
    onSave(categoryId, validation.name);
  };

  const resetToDefault = () => {
    if (!categoryId) return;
    const defaultCheck = validateSortFolderRename(categoryId, defaultName, folders);
    if (defaultCheck.ok) {
      onSave(categoryId, defaultCheck.name);
      return;
    }
    setText(defaultName);
    setTouched(true);
  };

  const showUseDefault = currentName.trim().toLowerCase() !== defaultName.toLowerCase();

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onOpened={focusField}
      title={copy.renameSheet.title(currentName)}
      subtitle={copy.examples[id]}
      testID="rename-type-folder-sheet"
    >
      <TextField
        ref={fieldRef}
        onSurface
        label={copy.renameSheet.label}
        help={copy.renameSheet.help}
        value={text}
        onChangeText={(v) => {
          setText(v);
          setTouched(true);
        }}
        autoCapitalize="words"
        autoCorrect={false}
        maxLength={64}
        error={errorText}
        onSubmitEditing={submit}
        returnKeyType="done"
        accessibilityLabel={copy.renameSheet.label}
      />
      <View style={styles.actions}>
        <Button label={copy.renameSheet.cancel} variant="ghost" onPress={onClose} />
        {showUseDefault ? (
          <Button label={copy.renameSheet.useDefault(defaultName)} variant="ghost" onPress={resetToDefault} />
        ) : null}
        <Button label={copy.renameSheet.rename} onPress={submit} disabled={!validation.ok} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
});
