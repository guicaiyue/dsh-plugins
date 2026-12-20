import React from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';

import { GhostButton } from '../../../components/ui';
import {
  formatTime,
  jobCancellable,
  jobStatusLabel,
  type JobEntry,
} from '../chatModel';
import { createChatStyles } from '../styles';
import { useThemedStyles } from '../../../theme';
import { useI18n } from '../../../i18n';

export function JobsModal({
  visible,
  jobs,
  cancelError,
  cancelBusy,
  onClose,
  onCancelJob,
}: {
  visible: boolean;
  jobs: JobEntry[];
  cancelError: string | null;
  cancelBusy: string | null;
  onClose: () => void;
  onCancelJob: (jobId: string) => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createChatStyles);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.jobsModalOverlay}>
        <View style={styles.jobsModalCard}>
          <View style={styles.jobsModalHeader}>
            <Text style={styles.jobsModalTitle}>{t('screens.jobsscreen.9')}</Text>
            <Pressable hitSlop={8} onPress={onClose}>
              <Text style={styles.jobsModalClose}>{t('components.attachmentimage.4')}</Text>
            </Pressable>
          </View>
          {cancelError ? (
            <Text style={styles.jobsModalError}>{cancelError}</Text>
          ) : null}
          {jobs.length === 0 ? (
            <Text style={styles.jobsEmpty}>{t('screens.jobsscreen.13')}</Text>
          ) : (
            <ScrollView style={styles.jobsList}>
              {jobs.map(job => (
                <View key={job.id} style={styles.jobRow}>
                  <View style={styles.jobMain}>
                    <Text style={styles.jobLabel} numberOfLines={2}>
                      {job.label || job.id}
                    </Text>
                    <Text style={styles.jobMeta} numberOfLines={2}>
                      {job.kind} · {jobStatusLabel(job.status, t)}
                      {job.startedAt
                        ? t('screens.chat.modals.jobsmodal.1', { v0: formatTime(job.startedAt) })
                        : ''}
                    </Text>
                    {job.detail ? (
                      <Text style={styles.jobDetail} numberOfLines={2}>
                        {job.detail}
                      </Text>
                    ) : null}
                  </View>
                  {jobCancellable(job.status) ? (
                    <GhostButton
                      label={cancelBusy === job.id ? t('screens.jobsscreen.19') : t('screens.agentpresetsscreen.8')}
                      tone="danger"
                      onPress={() => onCancelJob(job.id)}
                      disabled={cancelBusy !== null}
                    />
                  ) : null}
                </View>
              ))}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}
