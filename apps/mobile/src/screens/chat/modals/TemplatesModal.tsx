import React from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { GhostButton } from '../../../components/ui';
import {
  MAX_PROMPT_TEMPLATES,
  MAX_TEMPLATE_TITLE,
  type PromptTemplate,
} from '../../../storage/promptTemplates';
import { useTheme, useThemedStyles } from '../../../theme';
import { createChatStyles } from '../styles';
import { useI18n } from '../../../i18n';

export function TemplatesModal({
  visible,
  insetsBottom,
  templates,
  inputText,
  templateTitle,
  error,
  busy,
  onClose,
  onChangeTitle,
  onApply,
  onDelete,
  onSaveCurrent,
}: {
  visible: boolean;
  insetsBottom: number;
  templates: PromptTemplate[];
  inputText: string;
  templateTitle: string;
  error: string | null;
  busy: boolean;
  onClose: () => void;
  onChangeTitle: (value: string) => void;
  onApply: (template: PromptTemplate) => void;
  onDelete: (id: string) => void;
  onSaveCurrent: () => void;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createChatStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.templatesModalOverlay}>
        <View
          style={[
            styles.templatesModalCard,
            { paddingBottom: Math.max(14, insetsBottom + 12) },
          ]}
        >
          <View style={styles.templatesModalHeader}>
            <View style={styles.templatesModalHeading}>
              <Text style={styles.templatesModalTitle}>{t('screens.chat.modals.chatmenumodal.5')}</Text>
              <Text style={styles.templatesModalSub}>
                {t('screens.runtimelinescreen.15')} {templates.length} {t('screens.chat.modals.templatesmodal.1')} {MAX_PROMPT_TEMPLATES} {t('screens.hostsettingsscreen.29')} </Text>
            </View>
            <Pressable hitSlop={8} onPress={onClose} disabled={busy}>
              <Text style={styles.templatesModalClose}>{t('components.attachmentimage.4')}</Text>
            </Pressable>
          </View>
          {error ? (
            <Text style={styles.templatesModalError}>{error}</Text>
          ) : null}
          {templates.length === 0 ? (
            <View style={styles.templatesEmpty}>
              <Text style={styles.templatesEmptyTitle}>{t('screens.chat.modals.templatesmodal.2')}</Text>
              <Text style={styles.templatesEmptyNote}>
                {t('screens.chat.modals.templatesmodal.3')} </Text>
            </View>
          ) : (
            <ScrollView style={styles.templatesList}>
              {templates.map(template => (
                <View key={template.id} style={styles.templateRow}>
                  <View style={styles.templateRowMain}>
                    <Text style={styles.templateRowTitle} numberOfLines={1}>
                      {template.title}
                    </Text>
                    <Text style={styles.templateRowText} numberOfLines={2}>
                      {template.text}
                    </Text>
                  </View>
                  <View style={styles.templateRowActions}>
                    <GhostButton
                      label={t('screens.modelmetascreen.40')}
                      onPress={() => onApply(template)}
                      disabled={busy}
                    />
                    <GhostButton
                      label={t('screens.agentpresetsscreen.9')}
                      tone="danger"
                      onPress={() => onDelete(template.id)}
                      disabled={busy}
                    />
                  </View>
                </View>
              ))}
            </ScrollView>
          )}
          <View style={styles.templateSaveArea}>
            <TextInput
              style={styles.templateNameInput}
              value={templateTitle}
              onChangeText={onChangeTitle}
              placeholder={t('screens.chat.modals.templatesmodal.4')}
              placeholderTextColor={colors.faint}
              maxLength={MAX_TEMPLATE_TITLE}
              editable={!busy}
            />
            <Text style={styles.templateSaveHint}>
              {inputText.trim()
                ? t('screens.chat.modals.templatesmodal.5')
                : t('screens.chatscreen.9')}
            </Text>
            <GhostButton
              label={busy ? t('screens.artifactsscreen.37') : t('screens.chat.modals.templatesmodal.6')}
              onPress={onSaveCurrent}
              disabled={busy || !inputText.trim()}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}
