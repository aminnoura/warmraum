import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { GroupCard } from '@/src/components/GroupCard';
import { ALL_ROOMS, resolveGroupAins, type HeatingAction, type HeatingGroup } from '@/src/fritz';
import { useGroupAction, useRooms } from '@/src/hooks/useHeating';
import { getRoomDisplayName, useConfigStore } from '@/src/store/configStore';
import { GROUP_COLORS, GROUP_ICONS, useAppTheme } from '@/src/theme/theme';

export default function GroupsScreen() {
  const theme = useAppTheme();
  const { data: rooms = [] } = useRooms();
  const groupAction = useGroupAction();

  const groups = useConfigStore((s) => s.groups);
  const roomLimits = useConfigStore((s) => s.roomLimits);
  const upsertGroup = useConfigStore((s) => s.upsertGroup);
  const deleteGroup = useConfigStore((s) => s.deleteGroup);
  const showToast = useConfigStore((s) => s.showToast);

  const [busyGroupId, setBusyGroupId] = useState<string | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string>('home');
  const [color, setColor] = useState<string>(GROUP_COLORS[0]);
  const [selectedAins, setSelectedAins] = useState<string[]>([]);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setIcon('home');
    setColor(GROUP_COLORS[groups.length % GROUP_COLORS.length]);
    setSelectedAins(rooms.map((r) => r.ain));
    setModalVisible(true);
  };

  const openEdit = (group: HeatingGroup) => {
    setEditingId(group.id);
    setName(group.name);
    setIcon(group.icon);
    setColor(group.color);
    setSelectedAins([...resolveGroupAins(group, rooms)]);
    setModalVisible(true);
  };

  const toggleAin = (ain: string) => {
    setSelectedAins((prev) =>
      prev.includes(ain) ? prev.filter((x) => x !== ain) : [...prev, ain]
    );
  };

  const handleSave = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      Alert.alert('Group Name Required', 'Please enter a name for this group.');
      return;
    }
    if (selectedAins.length === 0) {
      Alert.alert('Select Rooms', 'Choose at least one thermostat for this group.');
      return;
    }
    // A group that covers every room keeps doing so when thermostats are added later.
    const coversAll =
      groups.find((g) => g.id === editingId)?.ains.includes(ALL_ROOMS) &&
      rooms.every((r) => selectedAins.includes(r.ain));
    upsertGroup({
      id: editingId ?? `group-${Date.now()}`,
      name: trimmed,
      icon,
      color,
      ains: coversAll ? [ALL_ROOMS] : selectedAins,
    });
    setModalVisible(false);
    showToast(editingId ? `Updated "${trimmed}"` : `Created group "${trimmed}"`, 'success');
  };

  const handleDelete = () => {
    if (!editingId) return;
    Alert.alert('Delete Group?', `Remove "${name}"? Thermostats are not affected.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteGroup(editingId);
          setModalVisible(false);
          showToast('Group deleted', 'info');
        },
      },
    ]);
  };

  const handleGroupTrigger = (group: HeatingGroup, action: HeatingAction) => {
    if (action.type === 'off') {
      Alert.alert(
        `Turn Off ${group.name}?`,
        'Frost protection remains active in each thermostat.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Turn Off',
            style: 'destructive',
            onPress: () => runGroupAction(group, action),
          },
        ]
      );
      return;
    }
    runGroupAction(group, action);
  };

  const runGroupAction = (group: HeatingGroup, action: HeatingAction) => {
    setBusyGroupId(group.id);
    groupAction.mutate(
      { group, action, rooms },
      { onSettled: () => setBusyGroupId(null) }
    );
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.bg }]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.introRow}>
          <Text style={[styles.introText, { color: theme.textMuted }]}>
            Rooms can belong to multiple groups. Tap Boost to use your default duration,
            or long-press Boost to pick 5m / 15m / 30m / 60m.
          </Text>
          <Pressable
            onPress={openCreate}
            style={({ pressed }) => [
              styles.addBtn,
              { backgroundColor: theme.accent, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Ionicons name="add" size={18} color="#FFFFFF" />
            <Text style={styles.addBtnText}>New</Text>
          </Pressable>
        </View>

        {groups.map((group) => (
          <GroupCard
            key={group.id}
            group={group}
            rooms={rooms}
            roomLimits={roomLimits}
            busy={busyGroupId === group.id}
            onAction={(action) => handleGroupTrigger(group, action)}
            onEdit={() => openEdit(group)}
          />
        ))}
      </ScrollView>

      {/* Create / Edit Group Modal */}
      <Modal
        visible={modalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setModalVisible(false)}
      >
        <SafeAreaView style={[styles.modalSafe, { backgroundColor: theme.bg }]}>
          <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
            <Pressable onPress={() => setModalVisible(false)}>
              <Text style={[styles.modalCancel, { color: theme.textMuted }]}>Cancel</Text>
            </Pressable>
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              {editingId ? 'Edit Group' : 'New Group'}
            </Text>
            <Pressable onPress={handleSave}>
              <Text style={[styles.modalSave, { color: theme.accent }]}>Save</Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.modalBody}>
            <Text style={[styles.label, { color: theme.textMuted }]}>Group Name</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="e.g. Upstairs, Work From Home"
              placeholderTextColor={theme.textSubtle}
              style={[
                styles.input,
                {
                  color: theme.text,
                  backgroundColor: theme.card,
                  borderColor: theme.border,
                },
              ]}
            />

            <Text style={[styles.label, { color: theme.textMuted }]}>Icon</Text>
            <View style={styles.paletteRow}>
              {GROUP_ICONS.map((ic) => (
                <Pressable
                  key={ic}
                  onPress={() => setIcon(ic)}
                  style={[
                    styles.iconChoice,
                    {
                      backgroundColor: icon === ic ? color + '25' : theme.card,
                      borderColor: icon === ic ? color : theme.border,
                    },
                  ]}
                >
                  <Ionicons
                    name={ic as keyof typeof Ionicons.glyphMap}
                    size={20}
                    color={icon === ic ? color : theme.textMuted}
                  />
                </Pressable>
              ))}
            </View>

            <Text style={[styles.label, { color: theme.textMuted }]}>Color</Text>
            <View style={styles.paletteRow}>
              {GROUP_COLORS.map((c) => (
                <Pressable
                  key={c}
                  onPress={() => setColor(c)}
                  style={[
                    styles.colorDot,
                    {
                      backgroundColor: c,
                      borderWidth: color === c ? 3 : 0,
                      borderColor: theme.text,
                    },
                  ]}
                />
              ))}
            </View>

            <Text style={[styles.label, { color: theme.textMuted }]}>
              Member Thermostats ({selectedAins.length} selected)
            </Text>
            <View
              style={[
                styles.roomsBox,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}
            >
              {rooms.map((room, idx) => {
                const checked = selectedAins.includes(room.ain);
                return (
                  <Pressable
                    key={room.ain}
                    onPress={() => toggleAin(room.ain)}
                    style={[
                      styles.roomCheckRow,
                      idx < rooms.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.roomCheckName, { color: theme.text }]}>
                        {getRoomDisplayName(room, roomLimits)}
                      </Text>
                      <Text style={[styles.roomCheckSub, { color: theme.textSubtle }]}>
                        {room.currentC !== null ? `${room.currentC.toFixed(1)} °C now` : room.ain}
                      </Text>
                    </View>
                    <Ionicons
                      name={checked ? 'checkbox' : 'square-outline'}
                      size={24}
                      color={checked ? color : theme.textSubtle}
                    />
                  </Pressable>
                );
              })}
            </View>

            {editingId && (
              <Pressable
                onPress={handleDelete}
                style={[styles.deleteBtn, { backgroundColor: theme.dangerSoft }]}
              >
                <Ionicons name="trash-outline" size={18} color={theme.danger} />
                <Text style={[styles.deleteText, { color: theme.danger }]}>
                  Delete Group
                </Text>
              </Pressable>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 32,
  },
  introRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  introText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 12,
  },
  addBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  modalSafe: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  modalCancel: {
    fontSize: 15,
    fontWeight: '600',
  },
  modalSave: {
    fontSize: 15,
    fontWeight: '800',
  },
  modalBody: {
    padding: 18,
    paddingBottom: 40,
  },
  label: {
    fontSize: 12.5,
    fontWeight: '700',
    marginTop: 14,
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 12,
    fontSize: 15,
  },
  paletteRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  iconChoice: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorDot: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  roomsBox: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  roomCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  roomCheckName: {
    fontSize: 15,
    fontWeight: '700',
  },
  roomCheckSub: {
    fontSize: 12,
    marginTop: 2,
  },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderRadius: 14,
    marginTop: 24,
  },
  deleteText: {
    fontSize: 14.5,
    fontWeight: '700',
  },
});
