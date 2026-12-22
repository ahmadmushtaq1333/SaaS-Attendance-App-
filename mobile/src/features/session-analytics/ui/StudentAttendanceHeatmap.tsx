import React, { useState, useEffect, useMemo } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { CheckCircle2, XCircle, Clock, Calendar } from 'lucide-react-native';
import { useAppColors, useThemeStore, Radius, FontSize } from '@/shared/constants/theme';
import { SessionLog } from '@/entities/session/api/student-api';

interface StudentAttendanceHeatmapProps {
  sessionLog: SessionLog[];
}

function formatPktDateTime(s: SessionLog): { date: string; time: string } {
  if (s.start_time) {
    try {
      const d = new Date(s.start_time);
      const date = d.toLocaleDateString('en-GB', {
        timeZone: 'Asia/Karachi',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      const time = d
        .toLocaleTimeString('en-US', {
          timeZone: 'Asia/Karachi',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        })
        .toUpperCase();
      return { date, time };
    } catch {
      // Fallback to pre-formatted PKT strings from backend
    }
  }
  return { date: s.date, time: s.time };
}

export const StudentAttendanceHeatmap: React.FC<StudentAttendanceHeatmapProps> = ({ sessionLog }) => {
  const colors = useAppColors();
  const isLightMode = useThemeStore((s) => s.isLightMode);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    if (!sessionLog.length) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !sessionLog.some((s) => s.session_id === selectedId)) {
      setSelectedId(sessionLog[sessionLog.length - 1].session_id);
    }
  }, [sessionLog, selectedId]);

  const { presentCount, absentCount } = useMemo(() => {
    const present = sessionLog.filter((s) => s.present).length;
    return { presentCount: present, absentCount: sessionLog.length - present };
  }, [sessionLog]);

  if (!sessionLog.length) return null;

  const safeColor = colors.emerald;
  const safeBg = isLightMode ? 'rgba(37, 99, 235, 0.10)' : 'rgba(79, 142, 247, 0.14)';
  const safeBorder = isLightMode ? 'rgba(37, 99, 235, 0.28)' : 'rgba(79, 142, 247, 0.34)';

  const criticalColor = isLightMode ? '#B91C1C' : '#FCA5A5';
  const criticalBg = isLightMode ? 'rgba(220, 38, 38, 0.08)' : 'rgba(239, 68, 68, 0.14)';
  const criticalBorder = isLightMode ? 'rgba(220, 38, 38, 0.24)' : 'rgba(248, 113, 113, 0.34)';

  const selected = sessionLog.find((s) => s.session_id === selectedId) || sessionLog[sessionLog.length - 1];
  const selectedDt = formatPktDateTime(selected);

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.glassC,
          borderColor: colors.glassBorder,
        },
      ]}
    >
      {/* Header & Legend */}
      <View style={styles.headerRow}>
        <Text style={[styles.title, { color: colors.textPrimary }]}>
          Session Overview
        </Text>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: safeColor }]} />
            <Text style={[styles.legendText, { color: colors.textMuted }]}>
              {presentCount} Present
            </Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: criticalColor }]} />
            <Text style={[styles.legendText, { color: colors.textMuted }]}>
              {absentCount} Absent
            </Text>
          </View>
        </View>
      </View>

      {/* Hairline Session Index Strip */}
      <View style={styles.grid}>
        {sessionLog.map((s) => {
          const isSelected = selected?.session_id === s.session_id;
          const dt = formatPktDateTime(s);
          return (
            <TouchableOpacity
              key={s.session_id}
              activeOpacity={0.75}
              onPress={() => setSelectedId(s.session_id)}
              accessibilityRole="button"
              accessibilityLabel={`Session ${s.session_number ?? s.session_id}: ${s.present ? 'Present' : 'Absent'} on ${dt.date} at ${dt.time}`}
              style={[
                styles.tile,
                {
                  backgroundColor: s.present ? safeBg : criticalBg,
                  borderColor: isSelected
                    ? colors.emerald
                    : s.present
                    ? safeBorder
                    : criticalBorder,
                  borderWidth: isSelected ? 1.5 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.tileText,
                  {
                    color: s.present ? safeColor : criticalColor,
                    fontWeight: isSelected ? '700' : '600',
                  },
                ]}
              >
                {s.session_number ?? s.session_id}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Hairline Inspector Row */}
      {selected && (
        <View style={[styles.detailRow, { borderTopColor: colors.glassInner }]}>
          {selected.present ? (
            <CheckCircle2 size={16} color={safeColor} />
          ) : (
            <XCircle size={16} color={criticalColor} />
          )}
          <View style={{ flex: 1 }}>
            <Text style={[styles.detailTitle, { color: colors.textPrimary }]} numberOfLines={2}>
              Session {selected.session_number ?? selected.session_id}
              {selected.topic ? ` — ${selected.topic}` : ''}
            </Text>
            <View style={styles.metaRow}>
              <View style={styles.metaItem}>
                <Calendar size={11} color={colors.textMuted} />
                <Text style={[styles.metaText, { color: colors.textMuted }]}>
                  {selectedDt.date}
                </Text>
              </View>
              <View style={styles.metaItem}>
                <Clock size={11} color={colors.textMuted} />
                <Text style={[styles.metaText, { color: colors.textMuted }]}>
                  {selectedDt.time}
                </Text>
              </View>
            </View>
          </View>
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor: selected.present ? safeBg : criticalBg,
                borderColor: selected.present ? safeBorder : criticalBorder,
              },
            ]}
          >
            <Text style={[styles.statusBadge, { color: selected.present ? safeColor : criticalColor }]}>
              {selected.present ? 'Present' : 'Absent'}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    borderRadius: Radius.md,
    borderWidth: 1,
    padding: 14,
    gap: 12,
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  title: {
    fontSize: FontSize.sm,
    fontWeight: '600',
  },
  legendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 2,
  },
  legendText: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tile: {
    width: 32,
    height: 30,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileText: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  detailTitle: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 2,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaText: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  statusPill: {
    borderWidth: 1,
    borderRadius: 99,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  statusBadge: {
    fontSize: 11,
    fontWeight: '600',
  },
});
