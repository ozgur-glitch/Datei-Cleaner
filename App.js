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
  TextInput,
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

const extractDateTimeMsFromFilename = (fileName) => {
  const dateMatch = fileName.match(/(20\d{2})[-_.](\d{2})[-_.](\d{2})/);
  if (!dateMatch) return 0;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]) - 1;
  const day = Number(dateMatch[3]);

  const afterDate = fileName.slice((dateMatch.index || 0) + dateMatch[0].length);
  const timeMatch = afterDate.match(/[-_T\s](\d{2})[-:.](\d{2})(?:[-:.](\d{2}))?/);

  const hour = timeMatch ? Number(timeMatch[1]) : 0;
  const minute = timeMatch ? Number(timeMatch[2]) : 0;
  const second = timeMatch && timeMatch[3] ? Number(timeMatch[3]) : 0;

  const dt = new Date(year, month, day, hour, minute, second);
  return Number.isNaN(dt.getTime()) ? 0 : dt.getTime();
};

const extractCopyIndex = (fileName) => {
  const match = fileName.match(/\((\d+)\)\.[^.]+$/);
  return match ? Number(match[1]) : 0;
};

const normalizeModTimeMs = (modTime) => {
  if (!modTime || typeof modTime !== 'number' || modTime <= 0) return 0;
  return modTime > 1e12 ? modTime : modTime * 1000;
};

const resolveEffectiveTimestampMs = (modTime, fileName) => {
  const modMs = normalizeModTimeMs(modTime);
  const nameMs = extractDateTimeMsFromFilename(fileName);

  if (modMs > 0) {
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

const parseExtensionsFilter = (rawFilter) => {
  if (!rawFilter || typeof rawFilter !== 'string') return [];
  const trimmed = rawFilter.trim().toLowerCase();
  if (!trimmed || trimmed === 'alle' || trimmed === '*') return [];

  return trimmed
    .split(/[,;\s]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((ext) => (ext.startsWith('.') ? ext : `.${ext}`));
};

const matchesExtensionFilter = (fileName, allowedExtensions) => {
  if (!allowedExtensions || allowedExtensions.length === 0) return true;
  const lowerName = fileName.toLowerCase();
  return allowedExtensions.some((ext) => lowerName.endsWith(ext));
};

// Erzeugt saubere SAF-URIs ohne doppeltes /tree/ für Haupt- und Unterordner
const buildCandidateDirUris = (entryUri) => {
  const candidates = [entryUri];
  try {
    const docMarker = '/document/';
    const treeMarker = '/tree/';
    const docIdx = entryUri.indexOf(docMarker);
    const treeIdx = entryUri.indexOf(treeMarker);

    if (docIdx !== -1 && treeIdx !== -1) {
      // Basis-Authority: z.B. "content://com.android.externalstorage.documents"
      const authorityPrefix = entryUri.slice(0, treeIdx);
      const docPart = decodeURIComponent(entryUri.slice(docIdx + docMarker.length));

      // Variante 2: Direkt als eigener Tree-URI (funktioniert zuverlässig auf Samsung/Android)
      const pureTreeUri = `${authorityPrefix}/tree/${encodeURIComponent(docPart)}`;
      if (!candidates.includes(pureTreeUri)) {
        candidates.push(pureTreeUri);
      }

      // Variante 3: Tree + Document identisch auf den Unterordner gesetzt
      const matchingTreeDocUri = `${authorityPrefix}/tree/${encodeURIComponent(docPart)}/document/${encodeURIComponent(docPart)}`;
      if (!candidates.includes(matchingTreeDocUri)) {
        candidates.push(matchingTreeDocUri);
      }
    }
  } catch (e) {
    // Ignorieren
  }
  return candidates;
};

// Prüft, ob ein Eintrag sicher ein Ordner ist (und NIEMALS als Datei behandelt werden darf)
const isEntryDirectory = (info, cleanName) => {
  if (info && info.isDirectory === true) return true;
  // Auf Android SAF haben Ordner oft size === 0 oder undefined und keine Dateiendung (z.B. "Uniformbestellungen")
  const hasFileExtension = /\.[a-zA-Z0-9]{1,8}$/.test(cleanName);
  if (!hasFileExtension && (!info || !info.size || info.size === 0)) {
    return true;
  }
  return false;
};

function MainApp() {
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [progressText, setProgressText] = useState('');

  const [stats, setStats] = useState({
    totalFreedBytes: 0,
    totalCleanedFiles: 0,
  });
  const [folders, setFolders] = useState([]);

  const [settingsVisible, setSettingsVisible] = useState(false);
  const [manualExpanded, setManualExpanded] = useState(false);

  const [activeFolderOptionsId, setActiveFolderOptionsId] = useState(null);
  const [draftIncludeSubfolders, setDraftIncludeSubfolders] = useState(true);
  const [draftExtensionsText, setDraftExtensionsText] = useState('');

  const theme = isDarkMode ? DARK_THEME : LIGHT_THEME;

  const readDirWithCandidates = async (targetUri) => {
    const candidates = buildCandidateDirUris(targetUri);
    for (const uri of candidates) {
      try {
        const res = await FileSystem.StorageAccessFramework.readDirectoryAsync(uri);
        if (Array.isArray(res)) {
          return res;
        }
      } catch (e) {
        // Nächsten Kandidaten probieren
      }
    }
    return null;
  };

  // Sortiert die Dateien eines einzelnen Verzeichnisses und trennt "behalten" (Index 0) von "löschbar" (Rest)
  const evaluateDirectoryFiles = (filesInDir) => {
    if (!filesInDir || filesInDir.length === 0) {
      return { latest: null, deletable: [] };
    }
    const sorted = [...filesInDir].sort((a, b) => {
      if (b.effectiveMs !== a.effectiveMs) {
        return b.effectiveMs - a.effectiveMs;
      }
      if (b.copyIndex !== a.copyIndex) {
        return b.copyIndex - a.copyIndex;
      }
      return b.name.localeCompare(a.name, 'de', { numeric: true, sensitivity: 'base' });
    });
    return {
      latest: sorted[0],
      deletable: sorted.length > 1 ? sorted.slice(1) : [],
    };
  };

  // Durchsucht ein Verzeichnis und optional alle Unterordner; wertet jeden Ordner einzeln aus
  const scanDirectoryTree = useCallback(
    async (
      dirUri,
      includeSubfolders,
      allowedExtensions,
      accumulator,
      visited = new Set()
    ) => {
      if (visited.has(dirUri)) return;
      visited.add(dirUri);

      const entries = await readDirWithCandidates(dirUri);
      if (!entries) return;

      const directFiles = [];
      const subDirUris = [];

      for (const entryUri of entries) {
        if (visited.has(entryUri)) continue;

        let info = null;
        try {
          info = await FileSystem.getInfoAsync(entryUri);
        } catch (e) {
          info = null;
        }

        if (info && info.exists === false) continue;

        const cleanName = extractFileNameOnly(entryUri);

        if (isEntryDirectory(info, cleanName)) {
          subDirUris.push(entryUri);
          continue;
        }

        if (!matchesExtensionFilter(cleanName, allowedExtensions)) {
          continue;
        }

        const effectiveMs = resolveEffectiveTimestampMs(
          info ? info.modificationTime : 0,
          cleanName
        );
        const copyIndex = extractCopyIndex(cleanName);

        directFiles.push({
          uri: entryUri,
          name: cleanName,
          size: (info && info.size) || 0,
          effectiveMs,
          copyIndex,
        });
      }

      // Dateien direkt in diesem Verzeichnis auswerten (neueste behalten, ältere löschen)
      if (directFiles.length > 0) {
        const { latest, deletable } = evaluateDirectoryFiles(directFiles);
        accumulator.allFiles.push(...directFiles);
        if (latest) {
          accumulator.keptFiles.push(latest);
        }
        accumulator.deletableFiles.push(...deletable);
      }

      // Falls aktiviert, alle gefundenen Unterordner rekursiv durchsuchen
      if (includeSubfolders && subDirUris.length > 0) {
        for (const subUri of subDirUris) {
          await scanDirectoryTree(
            subUri,
            includeSubfolders,
            allowedExtensions,
            accumulator,
            visited
          );
        }
      }
    },
    []
  );

  const inspectSingleFolder = useCallback(
    async (folderMeta) => {
      const { id, uri } = folderMeta;
      const includeSubfolders =
        folderMeta.includeSubfolders === undefined ? true : Boolean(folderMeta.includeSubfolders);
      const extensionsFilter =
        typeof folderMeta.extensionsFilter === 'string'
          ? folderMeta.extensionsFilter
          : '';
      const allowedExtensions = parseExtensionsFilter(extensionsFilter);
      const pureName = extractFolderNameOnly(uri);

      try {
        const accumulator = {
          allFiles: [],
          keptFiles: [],
          deletableFiles: [],
        };

        await scanDirectoryTree(uri, includeSubfolders, allowedExtensions, accumulator);

        // Für die Anzeige in der Karte die neueste behaltene Datei ermitteln
        accumulator.keptFiles.sort((a, b) => b.effectiveMs - a.effectiveMs);
        const latestFile =
          accumulator.keptFiles.length > 0 ? accumulator.keptFiles[0] : null;
        const deletableBytes = accumulator.deletableFiles.reduce(
          (sum, f) => sum + (f.size || 0),
          0
        );

        return {
          id,
          uri,
          label: pureName,
          includeSubfolders,
          extensionsFilter,
          files: accumulator.allFiles,
          deletableFiles: accumulator.deletableFiles,
          latestFile,
          keptCount: accumulator.keptFiles.length,
          deletableCount: accumulator.deletableFiles.length,
          deletableBytes,
          error: null,
        };
      } catch (err) {
        return {
          id,
          uri,
          label: pureName,
          includeSubfolders,
          extensionsFilter,
          files: [],
          deletableFiles: [],
          latestFile: null,
          keptCount: 0,
          deletableCount: 0,
          deletableBytes: 0,
          error: 'Ordner nicht zugänglich',
        };
      }
    },
    [scanDirectoryTree]
  );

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
            parsedFolders.map((f) =>
              inspectSingleFolder({
                ...f,
                includeSubfolders:
                  f.includeSubfolders === undefined ? true : Boolean(f.includeSubfolders),
              })
            )
          );
          setFolders(inspected);
        } else {
          setFolders(
            parsedFolders.map((f) => ({
              ...f,
              label: extractFolderNameOnly(f.uri),
              includeSubfolders:
                f.includeSubfolders === undefined ? true : Boolean(f.includeSubfolders),
              extensionsFilter: f.extensionsFilter || '',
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
    const cleanMeta = list.map((item) => ({
      id: item.id,
      uri: item.uri,
      label: extractFolderNameOnly(item.uri),
      includeSubfolders:
        item.includeSubfolders === undefined ? true : Boolean(item.includeSubfolders),
      extensionsFilter: item.extensionsFilter || '',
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

  const openFolderOptions = (folder) => {
    setActiveFolderOptionsId(folder.id);
    setDraftIncludeSubfolders(
      folder.includeSubfolders === undefined ? true : Boolean(folder.includeSubfolders)
    );
    setDraftExtensionsText(folder.extensionsFilter || '');
  };

  const saveFolderOptions = async () => {
    if (!activeFolderOptionsId) return;

    const normalizedFilter = draftExtensionsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((ext) => {
        const lower = ext.toLowerCase();
        if (lower === 'alle' || lower === '*') return lower;
        return lower.startsWith('.') ? lower : `.${lower}`;
      })
      .join(', ');

    const updatedMetaList = folders.map((f) =>
      f.id === activeFolderOptionsId
        ? {
            ...f,
            includeSubfolders: draftIncludeSubfolders,
            extensionsFilter: normalizedFilter,
          }
        : f
    );

    setActiveFolderOptionsId(null);
    await persistFoldersList(updatedMetaList);

    if (Platform.OS !== 'web') {
      setIsScanning(true);
      try {
        const reinspected = await Promise.all(
          updatedMetaList.map((f) => inspectSingleFolder(f))
        );
        setFolders(reinspected);
      } finally {
        setIsScanning(false);
      }
    } else {
      setFolders(updatedMetaList);
    }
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
        includeSubfolders: true,
        extensionsFilter: '',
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

  const cleanSingleFolderKeepLatest = async (targetFolder, onStepProgress) => {
    const fresh = await inspectSingleFolder(targetFolder);
    if (fresh.error || !fresh.deletableFiles || fresh.deletableFiles.length === 0) {
      return { freed: 0, count: 0 };
    }

    const filesToDelete = fresh.deletableFiles;
    let freed = 0;
    let deletedCount = 0;

    for (let i = 0; i < filesToDelete.length; i += 1) {
      const file = filesToDelete[i];
      if (onStepProgress) {
        onStepProgress(i + 1, filesToDelete.length);
      }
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
    const plannedTotal = folders.reduce(
      (sum, f) => sum + Math.max(0, f.deletableCount || 0),
      0
    );

    setIsCleaning(true);
    setProgressText(plannedTotal > 0 ? `Lösche 1 von ${plannedTotal}...` : 'Lösche...');

    let totalFreed = 0;
    let totalDeleted = 0;
    let processedCounter = 0;

    try {
      for (const folder of folders) {
        const res = await cleanSingleFolderKeepLatest(folder, () => {
          processedCounter += 1;
          const totalDisplay = Math.max(plannedTotal, processedCounter);
          setProgressText(`Lösche ${processedCounter} von ${totalDisplay}...`);
        });
        totalFreed += res.freed;
        totalDeleted += res.count;
      }

      setProgressText('Aktualisiere...');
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
      setProgressText('');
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
            const countInFolder = fresh.deletableCount;
            setIsCleaning(true);
            setProgressText(`Lösche 1 von ${countInFolder}...`);
            try {
              const res = await cleanSingleFolderKeepLatest(fresh, (current, total) => {
                setProgressText(`Lösche ${current} von ${total}...`);
              });
              setProgressText('Aktualisiere...');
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
              setProgressText('');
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

      <View style={styles.headerContainer}>
        <ImageBackground
          source={require('./header.png')}
          style={styles.headerImage}
          resizeMode="cover"
        />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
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
                  <Text style={[styles.circleProgressText, { color: theme.text, marginTop: 8 }]}>
                    {isCleaning ? progressText || 'Lösche...' : 'Prüfe...'}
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

        <TouchableOpacity
          style={[styles.addFolderBtn, { backgroundColor: theme.primary }]}
          onPress={addFolderViaPicker}
          disabled={isCleaning || isScanning}
        >
          <Text style={styles.addFolderBtnText}>+ Ordner hinzufügen</Text>
        </TouchableOpacity>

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
          folders.map((folder) => {
            const activeExtList = parseExtensionsFilter(folder.extensionsFilter);
            return (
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

                    <View style={styles.badgesRow}>
                      <View style={[styles.badge, { backgroundColor: theme.cardAlt }]}>
                        <Text style={[styles.badgeText, { color: theme.textSecondary }]}>
                          {folder.includeSubfolders ? 'Mit Unterordnern' : 'Nur Hauptordner'}
                        </Text>
                      </View>
                      <View style={[styles.badge, { backgroundColor: theme.primaryLight }]}>
                        <Text style={[styles.badgeText, { color: theme.primary }]}>
                          {activeExtList.length > 0
                            ? `Filter: ${activeExtList.join(', ')}`
                            : 'Filter: Alle Typen'}
                        </Text>
                      </View>
                    </View>
                  </View>

                  <View style={styles.actionChipsCol}>
                    <TouchableOpacity
                      style={[styles.removeChip, { backgroundColor: theme.cardAlt }]}
                      onPress={() => removeFolderFromSelection(folder.id)}
                    >
                      <Text style={[styles.removeChipText, { color: theme.textSecondary }]}>
                        Entfernen
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[
                        styles.filterChip,
                        { backgroundColor: theme.cardAlt, marginTop: 6 },
                      ]}
                      onPress={() => openFolderOptions(folder)}
                    >
                      <Text style={[styles.filterChipText, { color: theme.primary }]}>
                        Filter & Ordner
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>

                {folder.latestFile ? (
                  <View
                    style={[
                      styles.latestFileBox,
                      { backgroundColor: theme.successLight, borderColor: theme.success },
                    ]}
                  >
                    <Text style={[styles.latestLabel, { color: theme.success }]}>
                      {folder.keptCount > 1
                        ? `★ Aktuellste Dateien (${folder.keptCount} bleiben erhalten), z. B.:`
                        : '★ Aktuellste Datei (bleibt erhalten):'}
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
                    Keine passenden Dateien in diesem Ordner vorhanden.
                  </Text>
                )}

                {folder.deletableCount > 0 && (
                  <TouchableOpacity
                    style={[styles.singleCleanBtn, { backgroundColor: theme.dangerLight }]}
                    onPress={() => handleCleanOneFolder(folder)}
                    disabled={isCleaning}
                  >
                    <Text style={[styles.singleCleanText, { color: theme.danger }]}>
                      {isCleaning && progressText
                        ? progressText
                        : `Nur diesen Ordner bereinigen (${folder.deletableCount} löschen)`}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })
        )}
      </ScrollView>

      <Modal
        visible={Boolean(activeFolderOptionsId)}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setActiveFolderOptionsId(null)}
      >
        <View style={[styles.centerModalOverlay, { backgroundColor: theme.modalOverlay }]}>
          <View
            style={[
              styles.optionsCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.optionsTitle, { color: theme.text }]}>
              Ordner-Einstellungen
            </Text>

            <View style={styles.optionSwitchRow}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={[styles.settingTitle, { color: theme.text }]}>
                  Unterordner einbeziehen
                </Text>
                <Text style={[styles.settingDesc, { color: theme.textSecondary }]}>
                  Prüft auch Dateien in Unterordnern.
                </Text>
              </View>
              <Switch
                value={draftIncludeSubfolders}
                onValueChange={setDraftIncludeSubfolders}
                trackColor={{ false: '#CBD5E1', true: theme.primary }}
                thumbColor={'#FFFFFF'}
              />
            </View>

            <View style={{ marginTop: 16 }}>
              <Text style={[styles.settingTitle, { color: theme.text, marginBottom: 4 }]}>
                Dateityp-Filter (Endungen)
              </Text>
              <Text style={[styles.settingDesc, { color: theme.textSecondary, marginBottom: 8 }]}>
                Kommagetrennt angeben (z. B. .json, .zip, .bak) oder leer lassen für alle Dateien.
              </Text>
              <TextInput
                value={draftExtensionsText}
                onChangeText={setDraftExtensionsText}
                placeholder=".json, .zip, .bak"
                placeholderTextColor={theme.textSecondary}
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.extInput,
                  {
                    backgroundColor: theme.bg,
                    color: theme.text,
                    borderColor: theme.border,
                  },
                ]}
              />
            </View>

            <View style={styles.optionsBtnRow}>
              <TouchableOpacity
                style={[styles.optionCancelBtn, { backgroundColor: theme.cardAlt }]}
                onPress={() => setActiveFolderOptionsId(null)}
              >
                <Text style={[styles.optionCancelText, { color: theme.text }]}>
                  Abbrechen
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.optionSaveBtn, { backgroundColor: theme.primary }]}
                onPress={saveFolderOptions}
              >
                <Text style={styles.optionSaveText}>Speichern</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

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
                      Tippe auf „+ Ordner hinzufügen“, um Ordner auszuwählen. Über „Filter &
                      Ordner“ kannst du Unterordner einbeziehen und Dateitypen wie .json, .zip oder
                      .bak festlegen.
                    </Text>

                    <Text style={[styles.manualHeading, { color: theme.text }]}>
                      2. Der große runde Status- & Lösch-Button
                    </Text>
                    <Text style={[styles.manualText, { color: theme.textSecondary }]}>
                      • Grün (ALLES SAUBER): Tipp prüft alle Ordner neu.{'\n'}• Rot (Anzahl
                      sichtbar): Tipp löscht ältere Dateien mit Fortschrittsanzeige; pro Ordner
                      bleibt die Datei mit dem neuesten Datum und der spätesten Uhrzeit erhalten.
                    </Text>

                    <Text style={[styles.manualHeading, { color: theme.text }]}>
                      3. Lokale Datenspeicherung
                    </Text>
                    <Text style={[styles.manualText, { color: theme.textSecondary }]}>
                      Ordnerauswahl, Filter, Design-Modus und Speicherstatistik bleiben lokal
                      erhalten.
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
    paddingHorizontal: 10,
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
  circleProgressText: {
    fontSize: 12,
    fontWeight: '700',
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
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 8,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  actionChipsCol: {
    alignItems: 'flex-end',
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
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  filterChipText: {
    fontSize: 11,
    fontWeight: '700',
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
  centerModalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  optionsCard: {
    width: '100%',
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
  },
  optionsTitle: {
    fontSize: 18,
    fontWeight: '800',
    marginBottom: 14,
  },
  optionSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  extInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  optionsBtnRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 20,
  },
  optionCancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  optionCancelText: {
    fontSize: 13,
    fontWeight: '700',
  },
  optionSaveBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
  },
  optionSaveText: {
    color: '#FFFFFF',
    fontSize: 13,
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
