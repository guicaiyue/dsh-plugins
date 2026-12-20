import React, { useMemo, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import type { MobileClient } from '../api/client';
import type { QuestionCard, QuestionItem, QuestionOption } from '../types/api';
import { useTheme, useThemedStyles, type AppTheme } from '../theme';
import { GhostButton, PrimaryButton } from './ui';
import { useI18n } from '../i18n';

interface AnswerState {
  selected: string[];
  custom: string;
}

function optionsOf(question: QuestionItem): QuestionOption[] {
  if (Array.isArray(question.options) && question.options.length > 0) {
    return question.options;
  }
  if (question.intent && typeof question.intent.approve === 'string' && question.intent.approve) {
    return [{ label: question.intent.approve }];
  }
  return [];
}

export function QuestionCardView({
  card,
  client,
  onResolved,
}: {
  card: QuestionCard;
  client: MobileClient;
  onResolved: (rpcId: string) => void;
}) {
  const { t } = useI18n();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);

  const initial = useMemo(() => {
    const map: Record<string, AnswerState> = {};
    for (const question of card.questions) {
      map[question.id] = { selected: [], custom: '' };
    }
    return map;
  }, [card]);
  const [answers, setAnswers] = useState<Record<string, AnswerState>>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (question: QuestionItem, label: string) => {
    setAnswers(prev => {
      const state = prev[question.id] ?? { selected: [], custom: '' };
      const has = state.selected.includes(label);
      let selected: string[];
      if (question.multiSelect) {
        selected = has
          ? state.selected.filter(item => item !== label)
          : [...state.selected, label];
      } else {
        selected = has ? [] : [label];
      }
      return { ...prev, [question.id]: { ...state, selected } };
    });
    setError(null);
  };

  const setCustom = (questionId: string, custom: string) => {
    setAnswers(prev => ({
      ...prev,
      [questionId]: { ...(prev[questionId] ?? { selected: [], custom: '' }), custom },
    }));
    setError(null);
  };

  const submit = async () => {
    if (busy) {
      return;
    }
    const payload: Array<{ id: string; selected: string[]; custom?: string }> = [];
    for (const question of card.questions) {
      const state = answers[question.id] ?? { selected: [], custom: '' };
      const opts = optionsOf(question);
      const custom = state.custom.trim();
      if (opts.length > 0) {
        if (state.selected.length === 0) {
          setError(t('components.questioncardview.1'));
          return;
        }
        payload.push({ id: question.id, selected: state.selected });
      } else {
        if (!custom) {
          setError(t('components.questioncardview.2'));
          return;
        }
        payload.push({ id: question.id, selected: [], custom });
      }
    }
    setBusy(true);
    setError(null);
    try {
      await client.respondQuestion(card, payload);
      onResolved(card.rpcId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>{t('components.questioncardview.3')}</Text>
      {card.questions.map(question => {
        const state = answers[question.id] ?? { selected: [], custom: '' };
        const opts = optionsOf(question);
        return (
          <View key={question.id} style={styles.question}>
            {question.header ? (
              <Text style={styles.questionHeader}>{question.header}</Text>
            ) : null}
            <Text style={styles.questionText}>{question.question}</Text>
            {question.detail ? (
              <Text style={styles.questionDetail}>{question.detail}</Text>
            ) : null}
            {opts.length > 0 ? (
              <View style={styles.options}>
                {opts.map(option => {
                  const active = state.selected.includes(option.label);
                  return (
                    <Pressable
                      key={option.label}
                      style={[styles.option, active ? styles.optionActive : null]}
                      onPress={() => toggle(question, option.label)}
                      disabled={busy}
                    >
                      <View
                        style={[
                          styles.radio,
                          question.multiSelect ? styles.checkbox : styles.radioRound,
                          active ? styles.radioActive : null,
                        ]}
                      />
                      <View style={styles.optionBody}>
                        <Text
                          style={[
                            styles.optionLabel,
                            active ? styles.optionLabelActive : null,
                          ]}
                        >
                          {option.label}
                        </Text>
                        {option.description ? (
                          <Text style={styles.optionDescription}>
                            {option.description}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <TextInput
                style={styles.input}
                value={state.custom}
                onChangeText={text => setCustom(question.id, text)}
                placeholder={t('components.questioncardview.4')}
                placeholderTextColor={colors.faint}
                multiline
                editable={!busy}
              />
            )}
          </View>
        );
      })}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.actions}>
        <PrimaryButton
          label={t('components.questioncardview.5')}
          onPress={() => void submit()}
          busy={busy}
          style={styles.submit}
        />
        <GhostButton
          label={t('components.questioncardview.6')}
          onPress={() => onResolved(card.rpcId)}
          disabled={busy}
        />
      </View>
    </View>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors, radius } = theme;
  return StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.warning,
    borderRadius: radius.md,
    borderWidth: 1,
    marginHorizontal: 12,
    marginTop: 10,
    padding: 14,
  },
  title: {
    color: colors.warning,
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 8,
  },
  question: {
    marginBottom: 12,
  },
  questionHeader: {
    color: colors.muted,
    fontSize: 12,
    marginBottom: 4,
  },
  questionText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  questionDetail: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 6,
  },
  options: {
    gap: 8,
    marginTop: 10,
  },
  option: {
    alignItems: 'center',
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    padding: 10,
  },
  optionActive: {
    backgroundColor: colors.accentSoft,
    borderColor: colors.accent,
  },
  radio: {
    borderColor: colors.muted,
    borderWidth: 1.5,
    height: 16,
    width: 16,
  },
  radioRound: {
    borderRadius: 8,
  },
  checkbox: {
    borderRadius: 3,
  },
  radioActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  optionBody: {
    flex: 1,
  },
  optionLabel: {
    color: colors.text,
    fontSize: 13,
  },
  optionLabelActive: {
    color: colors.accent,
    fontWeight: '600',
  },
  optionDescription: {
    color: colors.muted,
    fontSize: 11,
    marginTop: 2,
  },
  input: {
    backgroundColor: colors.bg,
    borderColor: colors.border,
    borderRadius: radius.sm,
    borderWidth: 1,
    color: colors.text,
    fontSize: 13,
    marginTop: 10,
    minHeight: 44,
    padding: 10,
  },
  error: {
    color: colors.danger,
    fontSize: 12,
    marginBottom: 8,
  },
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  submit: {
    flex: 1,
    minHeight: 40,
  },
});
};
