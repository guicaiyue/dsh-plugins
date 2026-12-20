import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';

import type { DirectoryCrumb } from '../../types/api';
import { useThemedStyles, type AppTheme } from '../../theme';
import { useI18n } from '../../i18n';

export function FileCrumbBar({
  crumbs,
  onOpen,
}: {
  crumbs: DirectoryCrumb[];
  onOpen: (path: string) => void;
}) {
  const { t } = useI18n();
  const styles = useThemedStyles(createStyles);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.crumbBar}
      contentContainerStyle={styles.crumbBarContent}
    >
      {crumbs.map((crumb, index) => (
        <React.Fragment key={`${crumb.path}-${index}`}>
          {index > 0 ? <Text style={styles.crumbSep}>›</Text> : null}
          <Pressable
            onPress={() => onOpen(crumb.path)}
            accessibilityRole="button"
            accessibilityLabel={t('screens.components.filecrumbbar.1', { v0: crumb.path })}
          >
            <Text
              style={[
                styles.crumb,
                index === crumbs.length - 1 ? styles.crumbActive : null,
              ]}
            >
              {crumb.name || '/'}
            </Text>
          </Pressable>
        </React.Fragment>
      ))}
    </ScrollView>
  );
}

const createStyles = (theme: AppTheme) => {
  const { colors } = theme;
  return StyleSheet.create({
  crumbBar: {
    maxHeight: 38,
    marginBottom: 4,
  },
  crumbBarContent: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  crumb: {
    color: colors.accent,
    fontSize: 12,
    paddingHorizontal: 4,
  },
  crumbActive: {
    color: colors.text,
    fontWeight: '700',
  },
  crumbSep: {
    color: colors.faint,
    fontSize: 12,
    paddingHorizontal: 2,
  },
});
};
