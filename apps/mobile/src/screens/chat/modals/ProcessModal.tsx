import React from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';

import { GhostButton } from '../../../components/ui';
import {
  stepKey,
  stepStateLabel,
  type ProcessState,
  type StepDetailState,
} from '../chatModel';
import { createChatStyles } from '../styles';
import type { TurnStep } from '../../../types/api';
import { useTheme, useThemedStyles } from '../../../theme';
import { useI18n } from '../../../i18n';

function stepStateColor(
  state: string | undefined,
  colors: ReturnType<typeof useTheme>['colors'],
): string {
  switch (state) {
    case 'running':
      return colors.warning;
    case 'error':
      return colors.danger;
    case 'ok':
      return colors.success;
    case 'stopped':
      return colors.muted;
    default:
      return colors.faint;
  }
}

export function ProcessModal({
  visible,
  insetsTop,
  insetsBottom,
  processOpen,
  stepDetail,
  onClose,
  onBack,
  onLoadOlderSteps,
  onOpenStepDetail,
}: {
  visible: boolean;
  insetsTop: number;
  insetsBottom: number;
  processOpen: ProcessState | null;
  stepDetail: StepDetailState | null;
  onClose: () => void;
  onBack: () => void;
  onLoadOlderSteps: () => void;
  onOpenStepDetail: (step: TurnStep) => void;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createChatStyles);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.flex}>
        <View style={[styles.stepsHeader, { paddingTop: insetsTop + 6 }]}>
          {stepDetail ? (
            <GhostButton label={t('screens.agentpresetsscreen.11')} onPress={onBack} />
          ) : (
            <GhostButton label={t('components.attachmentimage.4')} onPress={onClose} />
          )}
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {stepDetail
                ? stepDetail.step.name ||
                  (stepDetail.step.kind === 'think' ? t('screens.chat.modals.processmodal.1') : t('screens.chat.modals.processmodal.2'))
                : t('screens.chat.modals.processmodal.3', { v0: processOpen?.count ?? 0 })}
            </Text>
            <Text style={styles.headerSub} numberOfLines={1}>
              {stepDetail
                ? stepDetail.step.kind === 'think'
                  ? t('screens.runtimelinescreen.7')
                  : t('screens.chat.modals.processmodal.4')
                : processOpen
                ? t('screens.chat.modals.processmodal.5', { v0: processOpen.olderSteps.length + processOpen.steps.length, v1: processOpen.count })
                : ''}
            </Text>
          </View>
          <View style={styles.headerSpacer} />
        </View>

        {stepDetail ? (
          <ScrollView
            style={styles.flex}
            contentContainerStyle={[
              styles.stepDetailContent,
              { paddingBottom: insetsBottom + 24 },
            ]}
          >
            {stepDetail.loading ? (
              <View style={styles.centerBox}>
                <ActivityIndicator color={colors.accent} />
                <Text style={styles.centerHint}>{t('screens.chat.modals.processmodal.6')}</Text>
              </View>
            ) : stepDetail.error ? (
              <View style={styles.processErrorBox}>
                <Text style={styles.processErrorText}>{stepDetail.error}</Text>
                <GhostButton
                  label={t('components.localimage.5')}
                  onPress={() => onOpenStepDetail(stepDetail.step)}
                />
              </View>
            ) : stepDetail.data ? (
              <>
                <View style={styles.stepDetailMeta}>
                  <Text style={styles.stepDetailState}>
                    {stepStateLabel(stepDetail.data.state, t) || t('screens.chat.modals.processmodal.7')}
                  </Text>
                  {stepDetail.data.truncated ? (
                    <Text style={styles.stepTruncated}>{t('screens.chat.modals.processmodal.8')}</Text>
                  ) : null}
                </View>
                {stepDetail.data.kind === 'think' ? (
                  <View style={styles.stepSection}>
                    <Text style={styles.stepSectionTitle}>{t('screens.chat.modals.processmodal.9')}</Text>
                    <Text style={styles.stepText} selectable>
                      {stepDetail.data.text || t('screens.chat.modals.processmodal.10')}
                    </Text>
                  </View>
                ) : (
                  <>
                    {stepDetail.data.name ? (
                      <Text style={styles.stepToolName}>
                        {stepDetail.data.name}
                      </Text>
                    ) : null}
                    <View style={styles.stepSection}>
                      <Text style={styles.stepSectionTitle}>{t('screens.chat.modals.processmodal.11')}</Text>
                      <Text style={styles.stepCode} selectable>
                        {stepDetail.data.argsRaw || t('screens.chat.modals.processmodal.12')}
                      </Text>
                    </View>
                    <View style={styles.stepSection}>
                      <Text style={styles.stepSectionTitle}>{t('screens.sessioninfoscreen.40')}</Text>
                      <Text style={styles.stepCode} selectable>
                        {stepDetail.data.output || t('screens.chat.modals.processmodal.13')}
                      </Text>
                    </View>
                    {Array.isArray(stepDetail.data.diffs) &&
                    stepDetail.data.diffs.length > 0 ? (
                      <View style={styles.stepSection}>
                        <Text style={styles.stepSectionTitle}>
                          {t('screens.chat.modals.processmodal.14')}{stepDetail.data.diffs.length}）
                        </Text>
                        <Text style={styles.stepCode} selectable>
                          {JSON.stringify(stepDetail.data.diffs, null, 2)}
                        </Text>
                      </View>
                    ) : null}
                  </>
                )}
              </>
            ) : (
              <Text style={styles.stepsEmpty}>{t('screens.chat.modals.processmodal.15')}</Text>
            )}
          </ScrollView>
        ) : processOpen ? (
          <ScrollView
            style={styles.flex}
            contentContainerStyle={[
              styles.stepsListContent,
              { paddingBottom: insetsBottom + 24 },
            ]}
          >
            {processOpen.error ? (
              <View style={styles.processErrorBox}>
                <Text style={styles.processErrorText}>{processOpen.error}</Text>
                <GhostButton label={t('components.localimage.5')} onPress={onLoadOlderSteps} />
              </View>
            ) : null}
            {processOpen.hasMoreOlder ? (
              <GhostButton
                label={processOpen.loadingMore ? t('screens.schedulesscreen.73') : t('screens.chat.modals.processmodal.16')}
                onPress={onLoadOlderSteps}
                disabled={processOpen.loadingMore}
                style={styles.stepsLoadMore}
              />
            ) : null}
            {[...processOpen.olderSteps, ...processOpen.steps].map(
              (step, index) => {
                const label =
                  step.kind === 'think' ? t('screens.runtimelinescreen.7') : step.name || t('screens.chat.modals.processmodal.4');
                const summary =
                  step.summary ||
                  step.name ||
                  (step.kind === 'think' ? t('screens.chat.modals.processmodal.17') : t('screens.chat.modals.processmodal.4'));
                return (
                  <Pressable
                    key={`${stepKey(step)}-${index}`}
                    onPress={() => onOpenStepDetail(step)}
                    style={({ pressed }) => [
                      styles.stepRow,
                      pressed ? styles.stepRowPressed : null,
                    ]}
                  >
                    <View
                      style={[
                        styles.stepDot,
                        { backgroundColor: stepStateColor(step.state, colors) },
                      ]}
                    />
                    <View style={styles.stepRowMain}>
                      <Text style={styles.stepSummary} numberOfLines={2}>
                        {summary}
                      </Text>
                      <Text style={styles.stepMeta}>
                        {label}
                        {step.state ? ` · ${stepStateLabel(step.state, t)}` : ''}
                      </Text>
                    </View>
                    <Text style={styles.stepChevron}>›</Text>
                  </Pressable>
                );
              },
            )}
            {processOpen.steps.length === 0 ? (
              <Text style={styles.stepsEmpty}>
                {t('screens.chat.modals.processmodal.18')} </Text>
            ) : null}
            <Text style={styles.stepsFootnote}>
              {t('screens.chat.modals.processmodal.19')} </Text>
          </ScrollView>
        ) : null}
      </View>
    </Modal>
  );
}
