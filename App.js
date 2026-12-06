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
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';

const STORAGE_KEYS = {
  THEME: '@datei_cleaner_theme_v1',
  STATS: '@datei_cleaner_stats_v1',
  HISTORY: '@datei_cleaner_history_v1',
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

const formatDate = (isoStringOrSec) => {
  try {
    if (!isoStringOrSec) return '–';
    const d =
      typeof isoStringOrSec === 'number'
        ? new Date(isoStringOrSec > 1e12 ? isoStringOrSec : isoStringOrSec * 1000)
        : new Date(isoStringOrSec);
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

const extractFolderLabel = (uri) => {
  try {
    const decoded = decodeURIComponent(uri);
    const cleaned = decoded.endsWith('/') ? decoded.slice(0, -1) : decoded;
    const lastColon = cleaned.lastIndexOf(':');
    if (lastColon !== -1 && lastColon < cleaned.length - 1) {
      return cleaned.slice(lastColon + 1);
    }
    const parts = cleaned.split('/');
    return parts[parts.length - 1] || 'Ausgewählter Ordner';
  } catch (e) {
    return 'Ausgewählter Ordner';
  }
};

const normalizeModTimeMs = (modTime) => {
  if (!modTime) return 0;
  return modTime > 1e12 ? modTime : modTime * 1000;
};

function MainApp() {
  const [isDarkMode, setIsDarkMode] = useState(false); // Standard: Hellmodus
  const [isLoading, setIsLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);

  // Persistente App-Daten
  const [stats, setStats] = useState({
    totalFreedBytes: 0,
    totalCleanedFiles: 0,
    lastScanDate: null,
  });
  const [folders, setFolders] = useState([]); // [{ id, uri, label, isSaf, files: [...], latestFile: {...} | null, deletableBytes: number }]
  const [history, setHistory] = useState([]);

  // UI-Zustand
  const [activeTab, setActiveTab] = useState('folders'); // 'folders' | 'history'
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [manualExpanded, setManualExpanded] = useState(false);

  const theme = isDarkMode ? DARK_THEME : LIGHT_THEME;

  // Analysiert einen einzelnen Ordner und ermittelt alle Dateien sowie die aktuellste Datei
  const inspectSingleFolder = useCallback(async (folderMeta) => {
    const { id, uri, label, isSaf } = folderMeta;
    try {
      const entries = isSaf
        ? await FileSystem.StorageAccessFramework.readDirectoryAsync(uri)
        : await FileSystem.readDirectoryAsync(uri);

      const fileInfos = [];
      for (const entry of entries) {
        const entryUri = isSaf
          ? entry
          : `${uri.endsWith('/') ? uri : `${uri}/`}${entry}`;

        const info = await FileSystem.getInfoAsync(entryUri);
        if (info.exists && !info.isDirectory) {
          const nameFromUri = decodeURIComponent(entryUri.split('/').pop() || entry);
          const cleanName = nameFromUri.includes('%3A')
            ? decodeURIComponent(nameFromUri).split(':').pop()
            : nameFromUri;

          fileInfos.push({
            uri: entryUri,
            name: cleanName || entry,
            size: info.size || 0,
            modificationTime: info.modificationTime || 0,
            modMs: normalizeModTimeMs(info.modificationTime),
          });
        }
      }

      // Nach Änderungszeit absteigend sortieren: Index 0 ist die aktuellste/neueste Datei
      fileInfos.sort((a, b) => b.modMs - a.modMs);

      const latestFile = fileInfos.length > 0 ? fileInfos[0] : null;
      const deletableFiles = fileInfos.length > 1 ? fileInfos.slice(1) : [];
      const deletableBytes = deletableFiles.reduce((sum, f) => sum + (f.size || 0), 0);

      return {
        id,
        uri,
        label,
        isSaf,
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
        label,
        isSaf,
        files: [],
        latestFile: null,
        deletableCount: 0,
        deletableBytes: 0,
        error: 'Ordner aktuell nicht zugänglich',
      };
    }
  }, []);

  const refreshAllFolders = useCallback(
    async (folderList, showAlert = false) => {
      if (Platform.OS === 'web') {
        if (showAlert) {
          Alert.alert('Hinweis', 'Im Web-Browser ist kein lokaler Ordnerzugriff verfügbar.');
        }
        return [];
      }

      setIsScanning(true);
      try {
        const inspected = await Promise.all(
          folderList.map((f) => inspectSingleFolder(f))
        );
        setFolders(inspected);

        const updatedStats = {
          ...stats,
          lastScanDate: new Date().toISOString(),
        };
        setStats(updatedStats);
        await AsyncStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(updatedStats));

        if (showAlert) {
          const totalToDelete = inspected.reduce((s, item) => s + item.deletableCount, 0);
          Alert.alert(
            'Ordner aktualisiert',
            `${inspected.length} Ordner geprüft. ${totalToDelete} ältere Datei(en) können gelöscht werden (neueste Datei je Ordner bleibt erhalten).`
          );
        }
        return inspected;
      } finally {
        setIsScanning(false);
      }
    },
    [inspectSingleFolder, stats]
  );

  // Initiales Laden aus AsyncStorage
  useEffect(() => {
    const init = async () => {
      try {
        const [savedTheme, savedStats, savedHistory, savedFolders] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEYS.THEME),
          AsyncStorage.getItem(STORAGE_KEYS.STATS),
          AsyncStorage.getItem(STORAGE_KEYS.HISTORY),
          AsyncStorage.getItem(STORAGE_KEYS.FOLDERS),
        ]);

        if (savedTheme !== null) setIsDarkMode(JSON.parse(savedTheme));
        if (savedStats !== null) setStats(JSON.parse(savedStats));
        if (savedHistory !== null) setHistory(JSON.parse(savedHistory));

        const parsedFolders = savedFolders !== null ? JSON.parse(savedFolders) : [];
        if (parsedFolders.length > 0 && Platform.OS !== 'web') {
          const inspected = await Promise.all(
            parsedFolders.map((f) => inspectSingleFolder(f))
          );
          setFolders(inspected);
        } else {
          setFolders(parsedFolders);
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
    const cleanMeta = list.map(({ id, uri, label, isSaf }) => ({
      id,
      uri,
      label,
      isSaf,
    }));
    await AsyncStorage.setItem(STORAGE_KEYS.FOLDERS, JSON.stringify(cleanMeta));
  };

  // Theme umschalten & speichern
  const toggleTheme = async (value) => {
    setIsDarkMode(value);
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.THEME, JSON.stringify(value));
    } catch (error) {
      console.error('Theme konnte nicht gespeichert werden:', error);
    }
  };

  const updateStatsAndHistory = async (freedBytes, fileCount, actionTitle) => {
    const newStats = {
      totalFreedBytes: stats.totalFreedBytes + freedBytes,
      totalCleanedFiles: stats.totalCleanedFiles + fileCount,
      lastScanDate: new Date().toISOString(),
    };
    setStats(newStats);
    await AsyncStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(newStats));

    const newEntry = {
      id: Date.now().toString(),
      title: actionTitle,
      freedBytes,
      fileCount,
      timestamp: new Date().toISOString(),
    };
    const updatedHistory = [newEntry, ...history].slice(0, 50);
    setHistory(updatedHistory);
    await AsyncStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(updatedHistory));
  };

  // 1) Ordner auswählen (mehrfach nacheinander hinzufügbar)
  const addFolderViaPicker = async () => {
    if (Platform.OS === 'web') {
      Alert.alert('Web-Modus', 'Ordnerauswahl funktioniert auf Android/iOS.');
      return;
    }

    if (Platform.OS !== 'android') {
      Alert.alert(
        'Hinweis',
        'Die direkte Ordnerauswahl per System-Dialog nutzt unter Expo SDK 51 Android Storage Access Framework. Du kannst alternativ einen Test-Ordner anlegen.'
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
        Alert.alert('Bereits vorhanden', 'Dieser Ordner ist bereits in deiner Auswahl enthalten.');
        return;
      }

      const newMeta = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        uri: selectedUri,
        label: extractFolderLabel(selectedUri),
        isSaf: true,
      };

      const inspected = await inspectSingleFolder(newMeta);
      const updated = [inspected, ...folders];
      setFolders(updated);
      await persistFoldersList(updated);

      Alert.alert(
        'Ordner hinzugefügt',
        `„${inspected.label}“ (${inspected.files.length} Datei(en) gefunden) wurde zur Auswahl hinzugefügt.`
      );
    } catch (error) {
      Alert.alert('Fehler', 'Ordner konnte nicht ausgewählt werden.');
    }
  };

  // Test-Ordner mit mehreren Dateien (unterschiedliche Zeitpunkte) erstellen
  const createTestFolderWithFiles = async () => {
    if (Platform.OS === 'web') {
      Alert.alert('Web-Modus', 'Im Browser nicht verfügbar.');
      return;
    }
    try {
      const stamp = Date.now();
      const testDirUri = `${FileSystem.cacheDirectory}test_ordner_${stamp}/`;
      await FileSystem.makeDirectoryAsync(testDirUri, { intermediates: true });

      await FileSystem.writeAsStringAsync(
        `${testDirUri}01_aelteste_datei.txt`,
        'Älteste Testdatei '.repeat(1500)
      );
      await new Promise((r) => setTimeout(r, 80));
      await FileSystem.writeAsStringAsync(
        `${testDirUri}02_mittlere_datei.txt`,
        'Mittlere Testdatei '.repeat(2000)
      );
      await new Promise((r) => setTimeout(r, 80));
      await FileSystem.writeAsStringAsync(
        `${testDirUri}03_aktuellste_datei.txt`,
        'Aktuellste Testdatei (bleibt erhalten!) '.repeat(1000)
      );

      const newMeta = {
        id: `test_${stamp}`,
        uri: testDirUri,
        label: `Test-Ordner #${String(stamp).slice(-4)}`,
        isSaf: false,
      };

      const inspected = await inspectSingleFolder(newMeta);
      const updated = [inspected, ...folders];
      setFolders(updated);
      await persistFoldersList(updated);

      Alert.alert(
        'Test-Ordner erstellt',
        `„${inspected.label}“ enthält 3 Dateien. Beim Bereinigen wird nur „${
          inspected.latestFile ? inspected.latestFile.name : 'die neueste Datei'
        }“ behalten.`
      );
    } catch (e) {
      Alert.alert('Fehler', 'Test-Ordner konnte nicht erstellt werden.');
    }
  };

  // Ordner aus der Auswahl entfernen (löscht NICHT die Dateien im Ordner)
  const removeFolderFromSelection = async (folderId) => {
    const updated = folders.filter((f) => f.id !== folderId);
    setFolders(updated);
    await persistFoldersList(updated);
  };

  // 2) Alle Dateien in einem Ordner löschen – AUSSER der aktuellsten/neuesten Datei
  const cleanSingleFolderKeepLatest = async (targetFolder) => {
    const fresh = await inspectSingleFolder(targetFolder);
    if (fresh.error) {
      Alert.alert('Zugriffsfehler', fresh.error);
      return { freed: 0, count: 0 };
    }

    if (fresh.files.length <= 1) {
      return { freed: 0, count: 0 };
    }

    // fresh.files[0] ist die aktuellste Datei (höchste modificationTime) -> wird NICHT gelöscht
    const filesToDelete = fresh.files.slice(1);
    let freed = 0;
    let deletedCount = 0;

    for (const file of filesToDelete) {
      try {
        if (fresh.isSaf) {
          await FileSystem.StorageAccessFramework.deleteAsync(file.uri, {
            idempotent: true,
          });
        } else {
          await FileSystem.deleteAsync(file.uri, { idempotent: true });
        }
        freed += file.size || 0;
        deletedCount += 1;
      } catch (err) {
        console.warn('Datei konnte nicht gelöscht werden:', file.name, err);
      }
    }

    return { freed, count: deletedCount };
  };

  // Knopfdruck: Alle ausgewählten Ordner bereinigen (jeweils die neueste Datei behalten)
  const cleanAllSelectedFoldersKeepLatest = async () => {
    if (folders.length === 0) {
      Alert.alert('Keine Ordner', 'Bitte wähle zuerst mindestens einen Ordner aus.');
      return;
    }

    const totalDeletableFiles = folders.reduce((s, f) => s + (f.deletableCount || 0), 0);
    if (totalDeletableFiles === 0) {
      Alert.alert(
        'Nichts zu löschen',
        'In den ausgewählten Ordnern befindet sich jeweils höchstens 1 Datei (die aktuellste bleibt immer erhalten).'
      );
      return;
    }

    Alert.alert(
      'Ältere Dateien löschen?',
      `In ${folders.length} ausgewählten Ordner(n) werden ${totalDeletableFiles} ältere Datei(en) gelöscht. Die jeweils aktuellste Datei pro Ordner bleibt erhalten.`,
      [
        { text: 'Abbrechen', style: 'cancel' },
        {
          text: 'Jetzt bereinigen',
          style: 'destructive',
          onPress: async () => {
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
                await updateStatsAndHistory(
                  totalFreed,
                  totalDeleted,
                  `Bereinigt (${folders.length} Ordner, neueste Datei behalten)`
                );
              }

              Alert.alert(
                'Bereinigung abgeschlossen',
                `${totalDeleted} ältere Datei(en) gelöscht (${formatBytes(
                  totalFreed
                )} frei). Die jeweils aktuellste Datei wurde behalten.`
              );
            } finally {
              setIsCleaning(false);
            }
          },
        },
      ]
    );
  };

  // Einzelnen Ordner auf Knopfdruck bereinigen (neueste Datei behalten)
  const handleCleanOneFolder = async (folder) => {
    const fresh = await inspectSingleFolder(folder);
    if (fresh.deletableCount <= 0) {
      Alert.alert(
        'Bereits minimal',
        `In „${fresh.label}“ gibt es keine älteren Dateien zum Löschen (nur ${
          fresh.files.length === 1 ? 'die aktuellste Datei' : 'keine Dateien'
        }).`
      );
      return;
    }

    Alert.alert(
      `Ordner „${fresh.label}“ bereinigen?`,
      `${fresh.deletableCount} ältere Datei(en) werden gelöscht. „${
        fresh.latestFile ? fresh.latestFile.name : 'Neueste Datei'
      }“ bleibt erhalten.`,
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
                await updateStatsAndHistory(
                  res.freed,
                  res.count,
                  `Ordner „${fresh.label}“ (neueste Datei behalten)`
                );
              }
              Alert.alert(
                'Erledigt',
                `${res.count} Datei(en) gelöscht (${formatBytes(res.freed)} frei).`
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
      'Alle Daten zurücksetzen?',
      'Statistiken, Verlauf und gespeicherte Ordnerauswahl werden gelöscht.',
      [
        { text: 'Abbrechen', style: 'cancel' },
        {
          text: 'Zurücksetzen',
          style: 'destructive',
          onPress: async () => {
            const emptyStats = {
              totalFreedBytes: 0,
              totalCleanedFiles: 0,
              lastScanDate: null,
            };
            setStats(emptyStats);
            setHistory([]);
            setFolders([]);
            await Promise.all([
              AsyncStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(emptyStats)),
              AsyncStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify([])),
              AsyncStorage.setItem(STORAGE_KEYS.FOLDERS, JSON.stringify([])),
            ]);
          },
        },
      ]
    );
  };

  const totalDeletableCount = folders.reduce((s, f) => s + (f.deletableCount || 0), 0);
  const totalDeletableBytes = folders.reduce((s, f) => s + (f.deletableBytes || 0), 0);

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
    <SafeAreaView style={[styles.container, { backgroundColor: theme.bg }]}>
      <StatusBar
        barStyle={isDarkMode ? 'light-content' : 'dark-content'}
        backgroundColor={theme.bg}
      />

      {/* HEADER */}
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <View>
          <Text style={[styles.headerTitle, { color: theme.text }]}>🧹 Datei Cleaner</Text>
          <Text style={[styles.headerSubtitle, { color: theme.textSecondary }]}>
            Ordner bereinigen • Neueste Datei bleibt
          </Text>
        </View>
        <TouchableOpacity
          style={[styles.settingsBtn, { backgroundColor: theme.card, borderColor: theme.border }]}
          onPress={() => setSettingsVisible(true)}
          accessibilityLabel="Einstellungen öffnen"
        >
          <Text style={styles.settingsIcon}>⚙️</Text>
        </TouchableOpacity>
      </View>

      {/* STATISTIK */}
      <View style={styles.statsContainer}>
        <View style={[styles.statBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.statLabel, { color: theme.textSecondary }]}>FREIGEGEBEN GESAMT</Text>
          <Text style={[styles.statValue, { color: theme.primary }]}>
            {formatBytes(stats.totalFreedBytes)}
          </Text>
          <Text style={[styles.statSub, { color: theme.textSecondary }]}>
            {stats.totalCleanedFiles} Datei(en) gelöscht
          </Text>
        </View>

        <View style={[styles.statBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.statLabel, { color: theme.textSecondary }]}>ZUM LÖSCHEN BEREIT</Text>
          <Text
            style={[
              styles.statValue,
              { color: totalDeletableCount > 0 ? theme.danger : theme.success },
            ]}
          >
            {totalDeletableCount} Datei(en)
          </Text>
          <Text style={[styles.statSub, { color: theme.textSecondary }]}>
            {formatBytes(totalDeletableBytes)} in {folders.length} Ordner(n)
          </Text>
        </View>
      </View>

      {/* TABS */}
      <View style={[styles.tabBar, { backgroundColor: theme.cardAlt }]}>
        {[
          { key: 'folders', label: `📁 Ordner (${folders.length})` },
          { key: 'history', label: `🕒 Verlauf (${history.length})` },
        ].map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[
                styles.tabItem,
                isActive && { backgroundColor: theme.card, elevation: 2 },
              ]}
              onPress={() => setActiveTab(tab.key)}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: isActive ? theme.primary : theme.textSecondary },
                  isActive && { fontWeight: '700' },
                ]}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {activeTab === 'folders' && (
          <View>
            {/* Hauptaktionen: Ordner hinzufügen & Alle bis auf neueste löschen */}
            <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.cardTitle, { color: theme.text }]}>
                Ordnerauswahl & Bereinigung
              </Text>
              <Text style={[styles.cardDesc, { color: theme.textSecondary }]}>
                Wähle beliebig viele Ordner aus. Auf Knopfdruck werden alle Dateien in den
                ausgewählten Ordnern gelöscht – die jeweils aktuellste Datei bleibt immer erhalten.
              </Text>

              <View style={styles.buttonRow}>
                <TouchableOpacity
                  style={[styles.btnSecondary, { backgroundColor: theme.primaryLight }]}
                  onPress={addFolderViaPicker}
                  disabled={isCleaning || isScanning}
                >
                  <Text style={[styles.btnSecondaryText, { color: theme.primary }]}>
                    + Ordner wählen
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.btnPrimary,
                    {
                      backgroundColor: totalDeletableCount > 0 ? theme.danger : theme.cardAlt,
                    },
                  ]}
                  onPress={cleanAllSelectedFoldersKeepLatest}
                  disabled={isCleaning || totalDeletableCount === 0}
                >
                  <Text
                    style={[
                      styles.btnPrimaryText,
                      { color: totalDeletableCount > 0 ? '#FFFFFF' : theme.textSecondary },
                    ]}
                  >
                    {isCleaning ? 'Lösche...' : '🗑️ Alle bis auf neueste'}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={styles.subActionRow}>
                <TouchableOpacity
                  style={[styles.miniBtn, { borderColor: theme.border }]}
                  onPress={() => refreshAllFolders(folders, true)}
                  disabled={isScanning}
                >
                  <Text style={[styles.miniBtnText, { color: theme.textSecondary }]}>
                    {isScanning ? 'Prüfe...' : '🔄 Ordner neu prüfen'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.miniBtn, { borderColor: theme.border }]}
                  onPress={createTestFolderWithFiles}
                >
                  <Text style={[styles.miniBtnText, { color: theme.textSecondary }]}>
                    + Test-Ordner anlegen
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Liste der ausgewählten Ordner */}
            <Text style={[styles.sectionHeader, { color: theme.text }]}>
              Ausgewählte Ordner ({folders.length})
            </Text>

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
                  Tippe oben auf „+ Ordner wählen“, um einen oder mehrere Ordner hinzuzufügen.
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
                          : `${folder.files.length} Datei(en) gesamt • ${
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
                      <Text
                        style={[styles.latestName, { color: theme.text }]}
                        numberOfLines={1}
                      >
                        {folder.latestFile.name} ({formatBytes(folder.latestFile.size)})
                      </Text>
                      <Text style={[styles.latestTime, { color: theme.textSecondary }]}>
                        Geändert: {formatDate(folder.latestFile.modificationTime)}
                      </Text>
                    </View>
                  ) : (
                    <Text style={[styles.noFilesHint, { color: theme.textSecondary }]}>
                      Keine Dateien in diesem Ordner vorhanden.
                    </Text>
                  )}

                  <TouchableOpacity
                    style={[
                      styles.singleCleanBtn,
                      {
                        backgroundColor:
                          folder.deletableCount > 0 ? theme.primaryLight : theme.cardAlt,
                      },
                    ]}
                    onPress={() => handleCleanOneFolder(folder)}
                    disabled={isCleaning || folder.deletableCount === 0}
                  >
                    <Text
                      style={[
                        styles.singleCleanText,
                        {
                          color:
                            folder.deletableCount > 0 ? theme.primary : theme.textSecondary,
                        },
                      ]}
                    >
                      {folder.deletableCount > 0
                        ? `Nur in diesem Ordner bereinigen (${folder.deletableCount} löschen)`
                        : 'Keine älteren Dateien zum Löschen'}
                    </Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>
        )}

        {activeTab === 'history' && (
          <View>
            <Text style={[styles.sectionHeader, { color: theme.text }]}>
              Bereinigungs-Protokoll ({history.length})
            </Text>

            {history.length === 0 ? (
              <View
                style={[
                  styles.emptyBox,
                  { backgroundColor: theme.card, borderColor: theme.border },
                ]}
              >
                <Text style={{ fontSize: 32, marginBottom: 8 }}>📜</Text>
                <Text style={[styles.emptyTitle, { color: theme.text }]}>Noch kein Verlauf</Text>
                <Text style={[styles.emptyDesc, { color: theme.textSecondary }]}>
                  Bereinigungen werden hier dauerhaft gespeichert.
                </Text>
              </View>
            ) : (
              history.map((entry) => (
                <View
                  key={entry.id}
                  style={[
                    styles.listItem,
                    { backgroundColor: theme.card, borderColor: theme.border },
                  ]}
                >
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={[styles.itemTitle, { color: theme.text }]}>{entry.title}</Text>
                    <Text style={[styles.itemSub, { color: theme.textSecondary }]}>
                      {formatDate(entry.timestamp)} • {entry.fileCount} Datei(en) gelöscht
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: theme.successLight }]}>
                    <Text style={[styles.badgeText, { color: theme.success }]}>
                      +{formatBytes(entry.freedBytes)}
                    </Text>
                  </View>
                </View>
              ))
            )}
          </View>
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
                      Tippe auf „+ Ordner wählen“, um einen Ordner freizugeben. Wiederhole den
                      Vorgang für weitere Ordner – alle ausgewählten Ordner bleiben gespeichert.
                    </Text>

                    <Text style={[styles.manualHeading, { color: theme.text }]}>
                      2. Alle Dateien außer der neuesten löschen
                    </Text>
                    <Text style={[styles.manualText, { color: theme.textSecondary }]}>
                      Bei „Alle bis auf neueste“ (oder einzeln pro Ordner) wird die Datei mit dem
                      aktuellsten Änderungsdatum geschützt und alle älteren Dateien werden gelöscht.
                    </Text>

                    <Text style={[styles.manualHeading, { color: theme.text }]}>
                      3. Lokale Datenspeicherung
                    </Text>
                    <Text style={[styles.manualText, { color: theme.textSecondary }]}>
                      Ordnerliste, Statistiken, Verlauf und Design-Modus werden lokal per
                      AsyncStorage gesichert.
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
                      🗑️ App-Daten, Ordnerliste & Verlauf zurücksetzen
                    </Text>
                    <Text style={[styles.settingDesc, { color: theme.textSecondary }]}>
                      Löscht lokale App-Daten und die gespeicherte Ordnerliste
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
                  <Text style={[styles.devLabel, { color: theme.textSecondary }]}>App-Name:</Text>
                  <Text style={[styles.devValue, { color: theme.text }]}>Datei Cleaner (v1.0.0)</Text>
                </View>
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
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  settingsBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  settingsIcon: {
    fontSize: 20,
  },
  statsContainer: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingTop: 16,
    gap: 12,
  },
  statBox: {
    flex: 1,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  statLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  statValue: {
    fontSize: 20,
    fontWeight: '800',
    marginVertical: 4,
  },
  statSub: {
    fontSize: 12,
  },
  tabBar: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 16,
    padding: 4,
    borderRadius: 12,
  },
  tabItem: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 9,
    alignItems: 'center',
  },
  tabText: {
    fontSize: 13,
    fontWeight: '600',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  card: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 18,
  },
  cardTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 6,
  },
  cardDesc: {
    fontSize: 13,
    lineHeight: 19,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  btnPrimary: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  btnSecondary: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnSecondaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  subActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
  },
  miniBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
  },
  miniBtnText: {
    fontSize: 12,
    fontWeight: '500',
  },
  sectionHeader: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 10,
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
    fontSize: 15,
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
  listItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
  },
  itemTitle: {
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 3,
  },
  itemSub: {
    fontSize: 12,
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  badgeText: {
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
