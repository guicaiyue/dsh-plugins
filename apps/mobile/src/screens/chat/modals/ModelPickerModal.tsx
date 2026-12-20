import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';

import { GhostButton, PrimaryButton } from '../../../components/ui';
import { parseModelOptions } from '../../../core/modelOptions';
import { useTheme, useThemedStyles } from '../../../theme';
import type {
  SessionModelsBody,
  SessionModelsGroup,
  SessionModelsModel,
  SessionModelsOptionChoice,
  SessionModelsOptionRow,
} from '../../../types/api';
import { createChatStyles } from '../styles';
import { useI18n } from '../../../i18n';

export interface ModelPickerStage {
  group: SessionModelsGroup;
  model: SessionModelsModel;
}

export function ModelPickerModal({
  visible,
  insetsBottom,
  models,
  pickerStage,
  selectedEffort,
  modelBusy,
  modelError,
  optionBusy,
  optionError,
  onClose,
  onSelectEffort,
  onOpenStage,
  onApplyModel,
  onBack,
  onApplyOption,
}: {
  visible: boolean;
  insetsBottom: number;
  models: SessionModelsBody | null;
  pickerStage: ModelPickerStage | null;
  selectedEffort: string | undefined;
  modelBusy: boolean;
  modelError: string | null;
  optionBusy: string | null;
  optionError: string | null;
  onClose: () => void;
  onSelectEffort: (effortId: string) => void;
  onOpenStage: (
    group: SessionModelsGroup,
    model: SessionModelsModel,
    initialEffort: string | undefined,
  ) => void;
  onApplyModel: (
    group: SessionModelsGroup,
    model: SessionModelsModel,
    effort?: string,
  ) => void | Promise<void>;
  onBack: () => void;
  onApplyOption: (
    row: SessionModelsOptionRow,
    choice: SessionModelsOptionChoice,
  ) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createChatStyles);

  const modelOptions = useMemo(
    () => parseModelOptions(models?.options),
    [models],
  );
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <Pressable style={styles.modalFill} onPress={onClose} />
        <View
          style={[
            styles.modelSheet,
            { paddingBottom: Math.max(insetsBottom, 16) },
          ]}
        >
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle} numberOfLines={1}>
              {pickerStage ? pickerStage.model.name : t('screens.chat.modals.modelpickermodal.1')}
            </Text>
            <GhostButton label={t('components.attachmentimage.4')} onPress={onClose} />
          </View>
          {modelError ? (
            <Text style={styles.modelError}>{modelError}</Text>
          ) : null}
          {!models ? (
            <ActivityIndicator
              color={colors.accent}
              size="large"
              style={styles.modelLoading}
            />
          ) : pickerStage ? (
            <ScrollView keyboardShouldPersistTaps="handled">
              <Text style={styles.stageHint}>{t('screens.chat.modals.modelpickermodal.2')}</Text>
              {(pickerStage.model.reasoning?.efforts ?? []).map(effort => {
                const active = selectedEffort === effort.id;
                return (
                  <Pressable
                    key={effort.id}
                    style={[
                      styles.effortRow,
                      active ? styles.effortRowActive : null,
                    ]}
                    onPress={() => onSelectEffort(effort.id)}
                  >
                    <View style={styles.effortBody}>
                      <Text
                        style={[
                          styles.effortName,
                          active ? styles.effortNameActive : null,
                        ]}
                      >
                        {effort.name}
                      </Text>
                      {effort.description ? (
                        <Text style={styles.effortDescription}>
                          {effort.description}
                        </Text>
                      ) : null}
                    </View>
                    <View
                      style={[
                        styles.effortRadio,
                        active ? styles.effortRadioActive : null,
                      ]}
                    />
                  </Pressable>
                );
              })}
              <PrimaryButton
                label={t('screens.chat.modals.modelpickermodal.3')}
                busy={modelBusy}
                onPress={() =>
                  void onApplyModel(
                    pickerStage.group,
                    pickerStage.model,
                    selectedEffort,
                  )
                }
                style={styles.modelConfirm}
              />
              <GhostButton
                label={t('screens.chat.modals.modelpickermodal.4')}
                onPress={onBack}
                style={styles.modelBack}
              />
            </ScrollView>
          ) : (
            <ScrollView keyboardShouldPersistTaps="handled">
              {(models.groups ?? []).map(group => (
                <View key={group.id}>
                  <Text style={styles.groupHeader}>{group.name}</Text>
                  {group.models.map(model => {
                    const active =
                      models.current?.provider === group.id &&
                      models.current?.model === model.id;
                    const hasEfforts =
                      (model.reasoning?.efforts?.length ?? 0) > 0;
                    return (
                      <Pressable
                        key={model.id}
                        style={[
                          styles.modelRow,
                          active ? styles.modelRowActive : null,
                        ]}
                        disabled={modelBusy}
                        onPress={() => {
                          if (hasEfforts) {
                            const efforts = model.reasoning?.efforts ?? [];
                            const initial = active
                              ? models.current?.reasoningEffort ??
                                model.reasoning?.defaultEffort ??
                                efforts[0]?.id
                              : model.reasoning?.defaultEffort ??
                                efforts[0]?.id;
                            onOpenStage(group, model, initial);
                          } else {
                            void onApplyModel(group, model);
                          }
                        }}
                      >
                        <View style={styles.modelRowBody}>
                          <View style={styles.modelTitleRow}>
                            <Text style={styles.modelName} numberOfLines={1}>
                              {model.name}
                            </Text>
                            {model.badge ? (
                              <View style={styles.modelBadge}>
                                <Text style={styles.modelBadgeText}>
                                  {model.badge.text}
                                </Text>
                              </View>
                            ) : null}
                            {active ? (
                              <Text style={styles.modelCurrent}>{t('screens.sessionsscreen.59')}</Text>
                            ) : null}
                          </View>
                          {model.description ? (
                            <Text style={styles.modelDesc} numberOfLines={2}>
                              {model.description}
                            </Text>
                          ) : null}
                        </View>
                        {hasEfforts ? (
                          <Text style={styles.modelChevron}>›</Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
              {(models.groups ?? []).length === 0 ? (
                <Text style={styles.modelEmpty}>
                  {t('screens.chat.modals.modelpickermodal.5')} </Text>
              ) : null}
              {(models.failures ?? []).length > 0 ? (
                <Text style={styles.modelFailures}>
                  {(models.failures ?? [])
                    .map(
                      failure =>
                        t('screens.chat.modals.modelpickermodal.6', { v0: failure.name || failure.id || t('modelPicker.providerFallback'), v1: failure.message || t('modelPicker.unavailable') }),
                    )
                    .join('\n')}
                </Text>
              ) : null}
              {modelOptions.length > 0 ? (
                <View style={styles.optionSection}>
                  <Text style={styles.groupHeader}>{t('screens.chat.modals.modelpickermodal.7')}</Text>
                  {optionError ? (
                    <Text style={styles.modelError}>{optionError}</Text>
                  ) : null}
                  {modelOptions.map(row => (
                    <View key={row.id} style={styles.optionBlock}>
                      <Text style={styles.optionTitle}>{row.title}</Text>
                      {row.choices.map(choice => {
                        const selected = row.value === choice.id;
                        return (
                          <Pressable
                            key={choice.id}
                            style={[
                              styles.effortRow,
                              selected ? styles.effortRowActive : null,
                              optionBusy !== null
                                ? styles.optionDisabled
                                : null,
                            ]}
                            disabled={optionBusy !== null}
                            onPress={() => {
                              void onApplyOption(row, choice);
                            }}
                          >
                            <View style={styles.effortBody}>
                              <Text
                                style={[
                                  styles.effortName,
                                  selected ? styles.effortNameActive : null,
                                ]}
                              >
                                {choice.name}
                              </Text>
                              {choice.description ? (
                                <Text
                                  style={styles.effortDescription}
                                  numberOfLines={2}
                                >
                                  {choice.description}
                                </Text>
                              ) : null}
                            </View>
                            <View
                              style={[
                                styles.effortRadio,
                                selected ? styles.effortRadioActive : null,
                              ]}
                            />
                          </Pressable>
                        );
                      })}
                    </View>
                  ))}
                </View>
              ) : null}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}
