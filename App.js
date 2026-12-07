import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  ScrollView,
  Switch,
  Modal,
  Alert,
  ActivityIndicator,
  Platform,
  StatusBar,
  ImageBackground,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';

const STORAGE_KEYS = {
  THEME: '@datei_cleaner_theme_v1',
  STATS: '@datei_cleaner_stats_v1',
  FOLDERS: '@datei_cleaner_selected_folders_v1',
};

const LIGHT_THEME = {
  mode: 'light',
  bg: '#F4F6F9',
  card: '#FFFFFF',
  cardAlt: '#EBF0F5',
  text: '#1A202C',
  textSecondary: '#64748B',
  primary: '#0066CC',
  primaryLight: '#E0F0FF',
  danger: '#DC2626',
  dangerLight: '#FEE2E2',
  success: '#16A34A',
  successLight: '#DCFCE7',
  border: '#E2E8F0',
  modalOverlay: 'rgba(15, 23, 42, 0.55)',
};

const DARK_THEME = {
  mode: 'dark',
  bg: '#0F172A',
  card: '#1E293B',
  cardAlt: '#334155',
  text: '#F8FAFC',
  textSecondary: '#94A3B8',
  primary: '#38BDF8',
  primaryLight: '#0C4A6E',
  danger: '#F87171',
  dangerLight: '#450A0A',
  success: '#4ADE80',
  successLight: '#052E16',
  border: '#334155',
  modalOverlay: 'rgba(0, 0, 0, 0.75)',
};

const formatBytes = (bytes, decimals = 2) => {
  if (!bytes || bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
};

const formatDate = (msTimestamp) => {
  try {
    if (!msTimestamp || msTimestamp <= 0) return '–';
    const d = new Date(msTimestamp);
    if (Number.isNaN(d.getTime())) return '–';
    return d.toLocaleDateString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch (e) {
    return '–';
  }
};

// Extrahiert ausschließlich den reinen Ordnernamen ohne übergeordnete Pfade
const extractFolderNameOnly = (uri) => {
  try {
    const decoded = decodeURIComponent(uri);
    const cleaned = decoded.endsWith('/') ? decoded.slice(0, -1) : decoded;
    const afterColon = cleaned.includes(':') ? cleaned.split(':').pop() : cleaned;
    const segments = afterColon.split('/').filter(Boolean);
    return segments.length > 0 ? segments[segments.length - 1] : 'Ordner';
  } catch (e) {
    return 'Ordner';
  }
};

// Extrahiert den reinen Dateinamen ohne Pfad
const extractFileNameOnly = (entryUri) => {
  try {
    const decoded = decodeURIComponent(entryUri);
    const afterColon = decoded.includes(':') ? decoded.split(':').pop() : decoded;
    const segments = afterColon.split('/').filter(Boolean);
    return segments.length > 0 ? segments[segments.length - 1] : 'Datei';
  } catch (e) {
    return 'Datei';
  }
};

// Liest optional Datum (YYYY-MM-DD) und Uhrzeit (HH-MM-SS oder HH-MM) aus dem Dateinamen
const extractDateTimeMsFromFilename = (fileName) => {
  const dateMatch = fileName.match(/(20\d{2})[-_.](\d{2})[-_.](\d{2})/);
  if (!dateMatch) return 0;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]) - 1;
  const day = Number(dateMatch[3]);

  // Sucht nach Uhrzeit nach dem Datum (z. B. _10-07-30 oder _10-07 oder 10:07)
  const afterDate = fileName.slice((dateMatch.index || 0) + dateMatch[0].length);
  const timeMatch = afterDate.match(/[-_T\s](\d{2})[-:.](\d{2})(?:[-:.](\d{2}))?/);

  const hour = timeMatch ? Number(timeMatch[1]) : 0;
  const minute = timeMatch ? Number(timeMatch[2]) : 0;
  const second = timeMatch && timeMatch[3] ? Number(timeMatch[3]) : 0;

  const dt = new Date(year, month, day, hour, minute, second);
  return Number.isNaN(dt.getTime()) ? 0 : dt.getTime();
};

// Extrahiert einen eventuellen Kopie-Index wie "(1)", "(2)" am Ende des Dateinamens
const extractCopyIndex = (fileName) => {
  const match = fileName.match(/\((\d+)\)\.[^.]+$/);
  return match ? Number(match[1]) : 0;
};

const normalizeModTimeMs = (modTime) => {
  if (!modTime || typeof modTime !== 'number' || modTime <= 0) return 0;
  return modTime > 1e12 ? modTime : modTime * 1000;
};

// Ermittelt den genauesten Zeitstempel (inkl. Uhrzeit) einer Datei
const resolveEffectiveTimestampMs = (modTime, fileName) => {
  const modMs = normalizeModTimeMs(modTime);
  const nameMs = extractDateTimeMsFromFilename(fileName);

  // Wenn modificationTime vorhanden ist, nutzen; falls kein Zeitstempel aus modificationTime kommt, Dateinamen-Datum/Zeit nutzen
  if (modMs > 0) {
    // Falls modificationTime nur auf Mitternacht (00:00:00) steht und im Namen eine Uhrzeit steckt, Uhrzeit addieren
    const d = new Date(modMs);
    if (
      d.getHours() === 0 &&
      d.getMinutes() === 0 &&
      d.getSeconds() === 0 &&
      nameMs > 0
    ) {
      const nd = new Date(nameMs);
      d.setHours(nd.getHours(), nd.getMinutes(), nd.getSeconds(), 0);
      return d.getTime();
    }
    return modMs;
  }

  return nameMs;
};

function MainApp() {
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);

  const [stats, setStats] = useState({
    totalFreedBytes: 0,
    totalCleanedFiles: 0,
  });
  const [folders, setFolders] = useState([]);

  const [settingsVisible, setSettingsVisible] = useState(false);
  const [manualExpanded, setManualExpanded] = useState(false);

  const theme = isDarkMode ? DARK_THEME : LIGHT_THEME;

  const inspectSingleFolder = useCallback(async (folderMeta) => {
    const { id, uri } = folderMeta;
    const pureName = extractFolderNameOnly(uri);
    try {
      const entries = await FileSystem.StorageAccessFramework.readDirectoryAsync(uri);

      const fileInfos = [];
      for (const entryUri of entries) {
        const info = await FileSystem.getInfoAsync(entryUri);
        if (info.exists && !info.isDirectory) {
          const cleanFileName = extractFileNameOnly(entryUri);
          const effectiveMs = resolveEffectiveTimestampMs(info.modificationTime, cleanFileName);
          const copyIndex = extractCopyIndex(cleanFileName);

          fileInfos.push({
            uri: entryUri,
            name: cleanFileName,
            size: info.size || 0,
            effectiveMs,
            copyIndex,
          });
        }
      }

      // 1. Nach Datum + Uhrzeit (effectiveMs) absteigend sortieren (spätere Uhrzeit zuerst)
      // 2. Bei exakt gleichem Zeitstempel nach Kopie-Index ((1) vor Original) und Namen sortieren
      fileInfos.sort((a, b) => {
        if (b.effectiveMs !== a.effectiveMs) {
          return b.effectiveMs - a.effectiveMs;
        }
        if (b.copyIndex !== a.copyIndex) {
          return b.copyIndex - a.copyIndex;
        }
        return b.name.localeCompare(a.name, 'de', { numeric: true, sensitivity: 'base' });
      });

      // Index 0 ist die aktuellste Datei (neuestes Datum + späteste Uhrzeit)
      const latestFile = fileInfos.length > 0 ? fileInfos[0] : null;
      const deletableFiles = fileInfos.length > 1 ? fileInfos.slice(1) : [];
      const deletableBytes = deletableFiles.reduce((sum, f) => sum + (f.size || 0), 0);

      return {
        id,
        uri,
        label: pureName,
        files: fileInfos,
        latestFile,
        deletableCount: deletableFiles.length,
        deletableBytes,
        error: null,
      };
    } catch (err) {
      return {
        id,
        uri,
        label: pureName,
        files: [],
        latestFile: null,
        deletableCount: 0,
        deletableBytes: 0,
        error: 'Ordner nicht zugänglich',
      };
    }
  }, []);

  const refreshAllFolders = useCallback(
    async (folderList, showFeedback = false) => {
      if (Platform.OS === 'web') {
        if (showFeedback) {
          Alert.alert('Hinweis', 'Im Web-Browser ist kein lokaler Ordnerzugriff verfügbar.');
        }
        return [];
      }

      if (folderList.length === 0) {
        if (showFeedback) {
          Alert.alert('Keine Ordner', 'Bitte zuerst einen Ordner hinzufügen.');
        }
        return [];
      }

      setIsScanning(true);
      try {
        const inspected = await Promise.all(
          folderList.map((f) => inspectSingleFolder(f))
        );
        setFolders(inspected);

        if (showFeedback) {
          const totalToDelete = inspected.reduce((s, item) => s + item.deletableCount, 0);
          Alert.alert(
            'Prüfung abgeschlossen',
            totalToDelete > 0
              ? `${totalToDelete} ältere Datei${totalToDelete === 1 ? '' : 'en'} gefunden.`
              : 'Keine älteren Dateien gefunden.'
          );
        }
        return inspected;
      } finally {
        setIsScanning(false);
      }
    },
    [inspectSingleFolder]
  );

  useEffect(() => {
    const init = async () => {
      try {
        const [savedTheme, savedStats, savedFolders] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEYS.THEME),
          AsyncStorage.getItem(STORAGE_KEYS.STATS),
          AsyncStorage.getItem(STORAGE_KEYS.FOLDERS),
        ]);

        if (savedTheme !== null) setIsDarkMode(JSON.parse(savedTheme));
        if (savedStats !== null) setStats(JSON.parse(savedStats));

        const parsedFolders = savedFolders !== null ? JSON.parse(savedFolders) : [];
        if (parsedFolders.length > 0 && Platform.OS !== 'web') {
          const inspected = await Promise.all(
            parsedFolders.map((f) => inspectSingleFolder(f))
          );
          setFolders(inspected);
        } else {
          setFolders(
            parsedFolders.map((f) => ({
              ...f,
              label: extractFolderNameOnly(f.uri),
            }))
          );
        }
      } catch (e) {
        console.error('Fehler beim Laden der Daten:', e);
      } finally {
        setIsLoading(false);
      }
    };
    init();
  }, [inspectSingleFolder]);

  const persistFoldersList = async (list) => {
    const cleanMeta = list.map(({ id, uri }) => ({
      id,
      uri,
      label: extractFolderNameOnly(uri),
    }));
    await AsyncStorage.setItem(STORAGE_KEYS.FOLDERS, JSON.stringify(cleanMeta));
  };

  const toggleTheme = async (value) => {
    setIsDarkMode(value);
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.THEME, JSON.stringify(value));
    } catch (error) {
      console.error('Theme konnte nicht gespeichert werden:', error);
    }
  };

  const updateStats = async (freedBytes, fileCount) => {
    const newStats = {
      totalFreedBytes: stats.totalFreedBytes + freedBytes,
      totalCleanedFiles: stats.totalCleanedFiles + fileCount,
    };
    setStats(newStats);
    await AsyncStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(newStats));
  };

  const addFolderViaPicker = async () => {
    if (Platform.OS !== 'android') {
      Alert.alert(
        'Hinweis',
        'Die Ordnerauswahl per System-Dialog ist auf Android-Geräten verfügbar.'
      );
      return;
    }

    try {
      const permissions =
        await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();

      if (!permissions.granted || !permissions.directoryUri) {
        return;
      }

      const selectedUri = permissions.directoryUri;
      const alreadyExists = folders.some((f) => f.uri === selectedUri);
      if (alreadyExists) {
        Alert.alert('Bereits vorhanden', 'Dieser Ordner wurde bereits hinzugefügt.');
        return;
      }

      const newMeta = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        uri: selectedUri,
        label: extractFolderNameOnly(selectedUri),
      };

      const inspected = await inspectSingleFolder(newMeta);
      const updated = [inspected, ...folders];
      setFolders(updated);
      await persistFoldersList(updated);
    } catch (error) {
      Alert.alert('Fehler', 'Ordner konnte nicht ausgewählt werden.');
    }
  };

  const removeFolderFromSelection = async (folderId) => {
    const updated = folders.filter((f) => f.id !== folderId);
    setFolders(updated);
    await persistFoldersList(updated);
  };

  const cleanSingleFolderKeepLatest = async (targetFolder) => {
    const fresh = await inspectSingleFolder(targetFolder);
    if (fresh.error || fresh.files.length <= 1) {
      return { freed: 0, count: 0 };
    }

    // fresh.files[0] ist die Datei mit dem neuesten Datum und der spätesten Uhrzeit -> bleibt erhalten
    const filesToDelete = fresh.files.slice(1);
    let freed = 0;
    let deletedCount = 0;

    for (const file of filesToDelete) {
      try {
        await FileSystem.StorageAccessFramework.deleteAsync(file.uri, {
          idempotent: true,
        });
        freed += file.size || 0;
        deletedCount += 1;
      } catch (err) {
        console.warn('Datei konnte nicht gelöscht werden:', file.name, err);
      }
    }

    return { freed, count: deletedCount };
  };

  const executeCleanAllFolders = async () => {
    setIsCleaning(true);
    let totalFreed = 0;
    let totalDeleted = 0;

    try {
      for (const folder of folders) {
        const res = await cleanSingleFolderKeepLatest(folder);
        totalFreed += res.freed;
        totalDeleted += res.count;
      }

      const reinspected = await Promise.all(
        folders.map((f) => inspectSingleFolder(f))
      );
      setFolders(reinspected);

      if (totalDeleted > 0) {
        await updateStats(totalFreed, totalDeleted);
      }

      Alert.alert(
        'Erledigt',
        `${totalDeleted} Datei${totalDeleted === 1 ? '' : 'en'} gelöscht (${formatBytes(totalFreed)} frei).`
      );
    } finally {
      setIsCleaning(false);
    }
  };

  const totalDeletableCount = folders.reduce((s, f) => s + (f.deletableCount || 0), 0);
  const totalDeletableBytes = folders.reduce((s, f) => s + (f.deletableBytes || 0), 0);
  const hasFilesToDelete = totalDeletableCount > 0;

  const handleBigCirclePress = async () => {
    if (isScanning || isCleaning) return;

    if (folders.length === 0) {
      Alert.alert('Keine Ordner', 'Bitte zuerst einen Ordner hinzufügen.');
      return;
    }

    const currentDeletable = folders.reduce((s, f) => s + (f.deletableCount || 0), 0);

    if (currentDeletable === 0) {
      await refreshAllFolders(folders, true);
      return;
    }

    Alert.alert(
      `${currentDeletable} Datei${currentDeletable === 1 ? '' : 'en'} löschen?`,
      `${formatBytes(totalDeletableBytes)} freigeben.`,
      [
        { text: 'Abbrechen', style: 'cancel' },
        {
          text: 'Jetzt löschen',
          style: 'destructive',
          onPress: executeCleanAllFolders,
        },
      ]
    );
  };

  const handleCleanOneFolder = async (folder) => {
    const fresh = await inspectSingleFolder(folder);
    if (fresh.deletableCount <= 0) {
      Alert.alert('Bereits sauber', 'Keine älteren Dateien vorhanden.');
      return;
    }

    Alert.alert(
      `„${fresh.label}“ bereinigen?`,
      `${fresh.deletableCount} ältere Datei${fresh.deletableCount === 1 ? '' : 'en'} löschen.`,
      [
        { text: 'Abbrechen', style: 'cancel' },
        {
          text: 'Löschen',
          style: 'destructive',
          onPress: async () => {
            setIsCleaning(true);
            try {
              const res = await cleanSingleFolderKeepLatest(fresh);
              const reinspected = await Promise.all(
                folders.map((f) => inspectSingleFolder(f))
              );
              setFolders(reinspected);

              if (res.count > 0) {
                await updateStats(res.freed, res.count);
              }
              Alert.alert(
                'Erledigt',
                `${res.count} Datei${res.count === 1 ? '' : 'en'} gelöscht (${formatBytes(res.freed)} frei).`
              );
            } finally {
              setIsCleaning(false);
            }
          },
        },
      ]
    );
  };

  const resetAllAppData = () => {
    Alert.alert(
      'App-Daten & Ordnerliste zurücksetzen?',
      'Statistiken und Ordnerauswahl löschen.',
      [
        { text: 'Abbrechen', style: 'cancel' },
        {
          text: 'Zurücksetzen',
          style: 'destructive',
          onPress: async () => {
            const emptyStats = {
              totalFreedBytes: 0,
              totalCleanedFiles: 0,
            };
            setStats(emptyStats);
            setFolders([]);
            await Promise.all([
              AsyncStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(emptyStats)),
              AsyncStorage.setItem(STORAGE_KEYS.FOLDERS, JSON.stringify([])),
            ]);
          },
        },
      ]
    );
  };

  if (isLoading) {
    return (
      <View style={[styles.centerContainer, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={{ color: theme.textSecondary, marginTop: 12 }}>
          Datei Cleaner wird geladen...
        </Text>
      </View>
    );
  }

  return (
    <SafeAreaView
      edges={['bottom', 'left', 'right']}
      style={[styles.container, { backgroundColor: theme.bg }]}
    >
      <StatusBar
        translucent
        backgroundColor="transparent"
        barStyle="light-content"
      />

      {/* VOLLFLÄCHIGES PANORAMA-HEADER-BILD (./header.png) OHNE TEXTE IM HEADER */}
      <View style={styles.headerContainer}>
        <ImageBackground
          source={require('./header.png')}
          style={styles.headerImage}
          resizeMode="cover"
        />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* GROSSER RUNDER AKTIONS-BUTTON (PRÜFEN & LÖSCHEN) */}
        <View style={styles.circleSection}>
          <TouchableOpacity
            activeOpacity={0.82}
            onPress={handleBigCirclePress}
            disabled={isScanning || isCleaning}
            style={[
              styles.bigCircleOuter,
              {
                borderColor: hasFilesToDelete ? theme.danger : theme.success,
                backgroundColor: hasFilesToDelete ? theme.dangerLight : theme.successLight,
              },
            ]}
          >
            <View
              style={[
                styles.bigCircleInner,
                {
                  backgroundColor: theme.card,
                  borderColor: hasFilesToDelete ? theme.danger : theme.success,
                },
              ]}
            >
              {isScanning || isCleaning ? (
                <>
                  <ActivityIndicator
                    size="large"
                    color={hasFilesToDelete ? theme.danger : theme.success}
                  />
                  <Text style={[styles.circleSubText, { color: theme.textSecondary, marginTop: 8 }]}>
                    {isCleaning ? 'Lösche...' : 'Prüfe...'}
                  </Text>
                </>
              ) : hasFilesToDelete ? (
                <>
                  <Text style={[styles.circleCount, { color: theme.danger }]}>
                    {totalDeletableCount}
                  </Text>
                  <Text style={[styles.circleMainLabel, { color: theme.danger }]}>
                    {totalDeletableCount === 1 ? 'DATEI LÖSCHEN' : 'DATEIEN LÖSCHEN'}
                  </Text>
                  <Text style={[styles.circleSubText, { color: theme.textSecondary }]}>
                    {formatBytes(totalDeletableBytes)}
                  </Text>
                </>
              ) : (
                <>
                  <Text style={[styles.circleCheckIcon, { color: theme.success }]}>✓</Text>
                  <Text style={[styles.circleMainLabel, { color: theme.success }]}>
                    ALLES SAUBER
                  </Text>
                  <Text style={[styles.circleSubText, { color: theme.textSecondary }]}>
                    Tippen zum Prüfen
                  </Text>
                </>
              )}
            </View>
          </TouchableOpacity>

          <Text style={[styles.freedSummaryText, { color: theme.textSecondary }]}>
            Bereits insgesamt freigegeben:{' '}
            <Text style={{ fontWeight: '700', color: theme.primary }}>
              {formatBytes(stats.totalFreedBytes)}
            </Text>{' '}
            ({stats.totalCleanedFiles} Dateien)
          </Text>
        </View>

        {/* ORDNER HINZUFÜGEN BUTTON */}
        <TouchableOpacity
          style={[styles.addFolderBtn, { backgroundColor: theme.primary }]}
          onPress={addFolderViaPicker}
          disabled={isCleaning || isScanning}
        >
          <Text style={styles.addFolderBtnText}>+ Ordner hinzufügen</Text>
        </TouchableOpacity>

        {/* ZAHNRAD NEBEN AUSGEWÄHLTE ORDNER */}
        <View style={styles.listHeaderRow}>
          <Text style={[styles.sectionHeader, { color: theme.text }]}>
            Ausgewählte Ordner ({folders.length})
          </Text>
          <TouchableOpacity
            style={[styles.settingsBtn, { backgroundColor: theme.card, borderColor: theme.border }]}
            onPress={() => setSettingsVisible(true)}
            accessibilityLabel="Einstellungen öffnen"
          >
            <Text style={styles.settingsIcon}>⚙️</Text>
          </TouchableOpacity>
        </View>

        {folders.length === 0 ? (
          <View
            style={[
              styles.emptyBox,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <Text style={{ fontSize: 32, marginBottom: 8 }}>📂</Text>
            <Text style={[styles.emptyTitle, { color: theme.text }]}>
              Noch keine Ordner ausgewählt
            </Text>
            <Text style={[styles.emptyDesc, { color: theme.textSecondary }]}>
              Tippe auf „+ Ordner hinzufügen“, um einen oder mehrere Ordner auszuwählen.
            </Text>
          </View>
        ) : (
          folders.map((folder) => (
            <View
              key={folder.id}
              style={[
                styles.folderCard,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}
            >
              <View style={styles.folderTopRow}>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={[styles.folderTitle, { color: theme.text }]} numberOfLines={1}>
                    📁 {folder.label}
                  </Text>
                  <Text style={[styles.folderMeta, { color: theme.textSecondary }]}>
                    {folder.error
                      ? folder.error
                      : `${folder.files.length} Datei${folder.files.length === 1 ? '' : 'en'} gesamt • ${
                          folder.deletableCount
                        } löschbar (${formatBytes(folder.deletableBytes)})`}
                  </Text>
                </View>

                <TouchableOpacity
                  style={[styles.removeChip, { backgroundColor: theme.cardAlt }]}
                  onPress={() => removeFolderFromSelection(folder.id)}
                >
                  <Text style={[styles.removeChipText, { color: theme.textSecondary }]}>
                    Entfernen
                  </Text>
                </TouchableOpacity>
              </View>

              {folder.latestFile ? (
                <View
                  style={[
                    styles.latestFileBox,
                    { backgroundColor: theme.successLight, borderColor: theme.success },
                  ]}
                >
                  <Text style={[styles.latestLabel, { color: theme.success }]}>
                    ★ Aktuellste Datei (bleibt erhalten):
                  </Text>
                  <Text style={[styles.latestName, { color: theme.text }]} numberOfLines={1}>
                    {folder.latestFile.name} ({formatBytes(folder.latestFile.size)})
                  </Text>
                  <Text style={[styles.latestTime, { color: theme.textSecondary }]}>
                    Stand: {formatDate(folder.latestFile.effectiveMs)}
                  </Text>
                </View>
              ) : (
                <Text style={[styles.noFilesHint, { color: theme.textSecondary }]}>
                  Keine Dateien in diesem Ordner vorhanden.
                </Text>
              )}

              {folder.deletableCount > 0 && (
                <TouchableOpacity
                  style={[styles.singleCleanBtn, { backgroundColor: theme.dangerLight }]}
                  onPress={() => handleCleanOneFolder(folder)}
                  disabled={isCleaning}
                >
                  <Text style={[styles.singleCleanText, { color: theme.danger }]}>
                    Nur diesen Ordner bereinigen ({folder.deletableCount} löschen)
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          ))
        )}
      </ScrollView>

      {/* EINSTELLUNGS-MODAL */}
      <Modal
        visible={settingsVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setSettingsVisible(false)}
      >
        <View style={[styles.modalOverlay, { backgroundColor: theme.modalOverlay }]}>
          <View style={[styles.modalContainer, { backgroundColor: theme.bg }]}>
            <View style={[styles.modalHeader, { borderBottomColor: theme.border }]}>
              <Text style={[styles.modalTitle, { color: theme.text }]}>⚙️ Einstellungen</Text>
              <TouchableOpacity
                onPress={() => setSettingsVisible(false)}
                style={[styles.closeBtn, { backgroundColor: theme.cardAlt }]}
              >
                <Text style={[styles.closeBtnText, { color: theme.text }]}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={styles.modalScroll}>
              <Text style={[styles.modalSectionLabel, { color: theme.textSecondary }]}>
                DARSTELLUNG
              </Text>
              <View
                style={[
                  styles.settingCard,
                  { backgroundColor: theme.card, borderColor: theme.border },
                ]}
              >
                <View style={styles.settingRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.settingTitle, { color: theme.text }]}>
                      Dunkelmodus (Dark Mode)
                    </Text>
                    <Text style={[styles.settingDesc, { color: theme.textSecondary }]}>
                      {isDarkMode ? 'Aktiviert' : 'Deaktiviert (Standard Hellmodus)'}
                    </Text>
                  </View>
                  <Switch
                    value={isDarkMode}
                    onValueChange={toggleTheme}
                    trackColor={{ false: '#CBD5E1', true: theme.primary }}
                    thumbColor={'#FFFFFF'}
                  />
                </View>
              </View>

              <Text style={[styles.modalSectionLabel, { color: theme.textSecondary }]}>
                HILFE & ANLEITUNG
              </Text>
              <View
                style={[
                  styles.settingCard,
                  { backgroundColor: theme.card, borderColor: theme.border },
                ]}
              >
                <TouchableOpacity
                  style={styles.settingRow}
                  onPress={() => setManualExpanded(!manualExpanded)}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.settingTitle, { color: theme.text }]}>
                      📖 Integriertes Benutzerhandbuch
                    </Text>
                    <Text style={[styles.settingDesc, { color: theme.textSecondary }]}>
                      Tippen zum {manualExpanded ? 'Einklappen' : 'Öffnen'}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 18, color: theme.primary }}>
                    {manualExpanded ? '▲' : '▼'}
                  </Text>
                </TouchableOpacity>

                {manualExpanded && (
                  <View style={[styles.manualBox, { borderTopColor: theme.border }]}>
                    <Text style={[styles.manualHeading, { color: theme.text }]}>
                      1. Mehrere Ordner auswählen
                    </Text>
                    <Text style={[styles.manualText, { color: theme.textSecondary }]}>
                      Tippe auf „+ Ordner hinzufügen“, um Ordner auszuwählen. In der Liste wird
                      jeweils der Ordnername angezeigt.
                    </Text>

                    <Text style={[styles.manualHeading, { color: theme.text }]}>
                      2. Der große runde Status- & Lösch-Button
                    </Text>
                    <Text style={[styles.manualText, { color: theme.textSecondary }]}>
                      • Grün (ALLES SAUBER): Tipp prüft alle Ordner neu.{'\n'}• Rot (Anzahl
                      sichtbar): Tipp löscht ältere Dateien; die Datei mit dem neuesten Datum und der
                      spätesten Uhrzeit bleibt erhalten.
                    </Text>

                    <Text style={[styles.manualHeading, { color: theme.text }]}>
                      3. Lokale Datenspeicherung
                    </Text>
                    <Text style={[styles.manualText, { color: theme.textSecondary }]}>
                      Ordnerauswahl, Design-Modus und Speicherstatistik bleiben lokal erhalten.
                    </Text>
                  </View>
                )}
              </View>

              <Text style={[styles.modalSectionLabel, { color: theme.textSecondary }]}>
                DATENVERWALTUNG
              </Text>
              <View
                style={[
                  styles.settingCard,
                  { backgroundColor: theme.card, borderColor: theme.border },
                ]}
              >
                <TouchableOpacity style={styles.settingRow} onPress={resetAllAppData}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.settingTitle, { color: theme.danger }]}>
                      🗑️ App-Daten & Ordnerliste zurücksetzen
                    </Text>
                  </View>
                </TouchableOpacity>
              </View>

              <Text style={[styles.modalSectionLabel, { color: theme.textSecondary }]}>
                ENTWICKLERINFORMATIONEN
              </Text>
              <View
                style={[
                  styles.settingCard,
                  { backgroundColor: theme.card, borderColor: theme.border },
                ]}
              >
                <View style={styles.devRow}>
                  <Text style={[styles.devLabel, { color: theme.textSecondary }]}>Entwickler:</Text>
                  <Text style={[styles.devValue, { color: theme.text }]}>Özgür Cetin</Text>
                </View>
                <View style={styles.devRow}>
                  <Text style={[styles.devLabel, { color: theme.textSecondary }]}>Kontakt / E-Mail:</Text>
                  <Text style={[styles.devValue, { color: theme.primary }]}>
                    ozgur.cetin@web.de
                  </Text>
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <MainApp />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerContainer: {
    width: '100%',
    height: 112,
    overflow: 'hidden',
    backgroundColor: '#0B4F9C',
  },
  headerImage: {
    width: '100%',
    height: '100%',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  circleSection: {
    alignItems: 'center',
    marginTop: 6,
    marginBottom: 18,
  },
  bigCircleOuter: {
    width: 196,
    height: 196,
    borderRadius: 98,
    borderWidth: 5,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 10,
  },
  bigCircleInner: {
    width: 168,
    height: 168,
    borderRadius: 84,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 12,
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
  },
  circleCount: {
    fontSize: 44,
    fontWeight: '900',
    lineHeight: 48,
  },
  circleCheckIcon: {
    fontSize: 42,
    fontWeight: '900',
    lineHeight: 46,
  },
  circleMainLabel: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.5,
    marginTop: 4,
    textAlign: 'center',
  },
  circleSubText: {
    fontSize: 12,
    marginTop: 3,
    textAlign: 'center',
  },
  freedSummaryText: {
    fontSize: 12,
    marginTop: 12,
    textAlign: 'center',
  },
  addFolderBtn: {
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 22,
  },
  addFolderBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  listHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    paddingHorizontal: 2,
  },
  sectionHeader: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  settingsBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  settingsIcon: {
    fontSize: 18,
  },
  emptyBox: {
    padding: 28,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  emptyDesc: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  folderCard: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 12,
  },
  folderTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  folderTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  folderMeta: {
    fontSize: 12,
    marginTop: 3,
  },
  removeChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  removeChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  latestFileBox: {
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  latestLabel: {
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 2,
  },
  latestName: {
    fontSize: 13,
    fontWeight: '600',
  },
  latestTime: {
    fontSize: 11,
    marginTop: 2,
  },
  noFilesHint: {
    fontSize: 12,
    marginTop: 10,
    fontStyle: 'italic',
  },
  singleCleanBtn: {
    marginTop: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 9,
    alignItems: 'center',
  },
  singleCleanText: {
    fontSize: 12,
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalContainer: {
    height: '88%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 18,
    borderBottomWidth: 1,
  },
  modalTitle: {
    fontSize: 19,
    fontWeight: '800',
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeBtnText: {
    fontSize: 16,
    fontWeight: '700',
  },
  modalScroll: {
    padding: 18,
    paddingBottom: 40,
  },
  modalSectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 8,
    marginTop: 8,
  },
  settingCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginBottom: 14,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  settingTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  settingDesc: {
    fontSize: 12,
    marginTop: 2,
  },
  manualBox: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: 1,
  },
  manualHeading: {
    fontSize: 14,
    fontWeight: '700',
    marginTop: 8,
    marginBottom: 4,
  },
  manualText: {
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 6,
  },
  devRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  devLabel: {
    fontSize: 13,
  },
  devValue: {
    fontSize: 13,
    fontWeight: '700',
  },
});
