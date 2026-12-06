import React, { useState, useEffect } from 'react';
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
import * as DocumentPicker from 'expo-document-picker';

const STORAGE_KEYS = {
  THEME: '@datei_cleaner_theme_v1',
  STATS: '@datei_cleaner_stats_v1',
  HISTORY: '@datei_cleaner_history_v1',
  WATCHLIST: '@datei_cleaner_watchlist_v1',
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

const formatDate = (isoString) => {
  try {
    const d = new Date(isoString);
    return d.toLocaleDateString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch (e) {
    return isoString;
  }
};

function MainApp() {
  const [isDarkMode, setIsDarkMode] = useState(false); // Standard: Hellmodus
  const [isLoading, setIsLoading] = useState(true);
  const [isScanning, setIsScanning] = useState(false);

  // App-Daten (Persistent über AsyncStorage)
  const [stats, setStats] = useState({
    totalFreedBytes: 0,
    totalCleanedFiles: 0,
    lastScanDate: null,
  });
  const [cacheItems, setCacheItems] = useState([]);
  const [watchlist, setWatchlist] = useState([]);
  const [history, setHistory] = useState([]);

  // Navigation & Modals
  const [activeTab, setActiveTab] = useState('cleaner'); // 'cleaner' | 'watchlist' | 'history'
  const [settingsVisible, setSettingsVisible] = useState(false);
  const [manualExpanded, setManualExpanded] = useState(false);

  const theme = isDarkMode ? DARK_THEME : LIGHT_THEME;

  // 1. Initiales Laden aus AsyncStorage
  useEffect(() => {
    loadPersistedData();
  }, []);

  const loadPersistedData = async () => {
    try {
      const [savedTheme, savedStats, savedHistory, savedWatchlist] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEYS.THEME),
        AsyncStorage.getItem(STORAGE_KEYS.STATS),
        AsyncStorage.getItem(STORAGE_KEYS.HISTORY),
        AsyncStorage.getItem(STORAGE_KEYS.WATCHLIST),
      ]);

      if (savedTheme !== null) {
        setIsDarkMode(JSON.parse(savedTheme));
      }
      if (savedStats !== null) {
        setStats(JSON.parse(savedStats));
      }
      if (savedHistory !== null) {
        setHistory(JSON.parse(savedHistory));
      }
      if (savedWatchlist !== null) {
        setWatchlist(JSON.parse(savedWatchlist));
      }

      await scanInternalCache(false);
    } catch (error) {
      console.error('Fehler beim Laden der Daten:', error);
    } finally {
      setIsLoading(false);
    }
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

  // Hilfsfunktion zum Speichern der Statistiken
  const updateStats = async (newStats) => {
    setStats(newStats);
    await AsyncStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(newStats));
  };

  // Hilfsfunktion zum Hinzufügen eines Verlaufseintrags
  const addHistoryEntry = async (actionTitle, freedBytes, fileCount) => {
    const newEntry = {
      id: Date.now().toString(),
      title: actionTitle,
      freedBytes,
      fileCount,
      timestamp: new Date().toISOString(),
    };
    const updatedHistory = [newEntry, ...history].slice(0, 50); // Max 50 Einträge behalten
    setHistory(updatedHistory);
    await AsyncStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(updatedHistory));
  };

  // 2. Echter Cache- & Temp-Scanner (Expo FileSystem)
  const scanInternalCache = async (showFeedback = true) => {
    if (Platform.OS === 'web') {
      if (showFeedback) {
        Alert.alert('Hinweis', 'Im Web-Browser ist kein nativer Dateisystem-Cache vorhanden.');
      }
      return;
    }

    setIsScanning(true);
    try {
      const foundFiles = [];
      const cacheDir = FileSystem.cacheDirectory;

      if (cacheDir) {
        const items = await FileSystem.readDirectoryAsync(cacheDir);
        for (const itemName of items) {
          // Interne Expo-Systemordner schützen
          if (itemName === 'ExponentExperienceData' || itemName === 'ImagePicker') continue;
          const fullUri = cacheDir + itemName;
          const info = await FileSystem.getInfoAsync(fullUri);
          if (info.exists && !info.isDirectory) {
            foundFiles.push({
              id: fullUri,
              name: itemName,
              uri: fullUri,
              size: info.size || 0,
              type: 'Temp / Cache',
            });
          }
        }
      }

      setCacheItems(foundFiles);

      const updatedStats = {
        ...stats,
        lastScanDate: new Date().toISOString(),
      };
      await updateStats(updatedStats);

      if (showFeedback) {
        Alert.alert(
          'Scan abgeschlossen',
          foundFiles.length > 0
            ? `${foundFiles.length} temporäre Datei(en) gefunden.`
            : 'Der App-Cache ist bereits vollständig sauber!'
        );
      }
    } catch (error) {
      console.error('Scan-Fehler:', error);
    } finally {
      setIsScanning(false);
    }
  };

  // Test-Datenmüll generieren (damit Nutzer die Bereinigung direkt testen können)
  const createDummyTempFiles = async () => {
    if (Platform.OS === 'web') {
      Alert.alert('Web-Modus', 'Dateisystem-Operationen sind nur auf Android/iOS verfügbar.');
      return;
    }
    try {
      const cacheDir = FileSystem.cacheDirectory;
      const samplePayload = 'TEMPORÄRE_CACHE_DATEN_'.repeat(2500); // ~55 KB pro Datei
      const file1 = `${cacheDir}temp_log_${Date.now()}.tmp`;
      const file2 = `${cacheDir}thumbnail_cache_${Date.now() + 1}.cache`;

      await FileSystem.writeAsStringAsync(file1, samplePayload);
      await FileSystem.writeAsStringAsync(file2, samplePayload + samplePayload);

      await scanInternalCache(false);
      Alert.alert('Test-Cache erstellt', 'Es wurden 2 temporäre Test-Dateien im Cache angelegt.');
    } catch (e) {
      Alert.alert('Fehler', 'Test-Dateien konnten nicht angelegt werden.');
    }
  };

  // Alle gefundenen Cache-Dateien löschen
  const cleanAllCache = async () => {
    if (cacheItems.length === 0) return;

    let freed = 0;
    let count = 0;

    for (const file of cacheItems) {
      try {
        await FileSystem.deleteAsync(file.uri, { idempotent: true });
        freed += file.size;
        count += 1;
      } catch (e) {
        console.warn('Datei konnte nicht gelöscht werden:', file.name);
      }
    }

    setCacheItems([]);
    const newStats = {
      ...stats,
      totalFreedBytes: stats.totalFreedBytes + freed,
      totalCleanedFiles: stats.totalCleanedFiles + count,
      lastScanDate: new Date().toISOString(),
    };
    await updateStats(newStats);
    await addHistoryEntry('Cache-Bereinigung durchgeführt', freed, count);

    Alert.alert(
      'Bereinigung erfolgreich',
      `${count} Datei(en) gelöscht und ${formatBytes(freed)} freigegeben.`
    );
  };

  // 3. Datei-Inspektor & Merkliste (über DocumentPicker)
  const pickFileForWatchlist = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        copyToCacheDirectory: true,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        const newItem = {
          id: Date.now().toString(),
          name: asset.name,
          size: asset.size || 0,
          mimeType: asset.mimeType || 'Unbekannt',
          uri: asset.uri,
          addedAt: new Date().toISOString(),
        };

        const updatedWatchlist = [newItem, ...watchlist];
        setWatchlist(updatedWatchlist);
        await AsyncStorage.setItem(STORAGE_KEYS.WATCHLIST, JSON.stringify(updatedWatchlist));
        Alert.alert('Hinzugefügt', `"${asset.name}" wurde in die Prüfliste aufgenommen.`);
      }
    } catch (error) {
      Alert.alert('Fehler', 'Datei konnte nicht ausgewählt werden.');
    }
  };

  const removeFromWatchlist = async (item) => {
    try {
      if (item.uri && Platform.OS !== 'web') {
        await FileSystem.deleteAsync(item.uri, { idempotent: true });
      }
      const updatedWatchlist = watchlist.filter((w) => w.id !== item.id);
      setWatchlist(updatedWatchlist);
      await AsyncStorage.setItem(STORAGE_KEYS.WATCHLIST, JSON.stringify(updatedWatchlist));

      const newStats = {
        ...stats,
        totalFreedBytes: stats.totalFreedBytes + (item.size || 0),
        totalCleanedFiles: stats.totalCleanedFiles + 1,
      };
      await updateStats(newStats);
      await addHistoryEntry(`Datei bereinigt: ${item.name}`, item.size || 0, 1);
    } catch (e) {
      console.error(e);
    }
  };

  // Kompletten Verlauf & Statistiken zurücksetzen
  const resetAllAppData = () => {
    Alert.alert(
      'Alle Daten zurücksetzen?',
      'Statistiken, Verlauf und die Datei-Merkliste werden unwiderruflich gelöscht.',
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
            setWatchlist([]);
            await Promise.all([
              AsyncStorage.setItem(STORAGE_KEYS.STATS, JSON.stringify(emptyStats)),
              AsyncStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify([])),
              AsyncStorage.setItem(STORAGE_KEYS.WATCHLIST, JSON.stringify([])),
            ]);
            Alert.alert('Zurückgesetzt', 'Alle lokalen App-Daten wurden gelöscht.');
          },
        },
      ]
    );
  };

  const totalCacheSize = cacheItems.reduce((acc, item) => acc + item.size, 0);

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
            Speicher-Optimierung & Analyse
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

      {/* STATISTIK-DASHBOARD */}
      <View style={styles.statsContainer}>
        <View style={[styles.statBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.statLabel, { color: theme.textSecondary }]}>BEREINIGT GESAMT</Text>
          <Text style={[styles.statValue, { color: theme.primary }]}>
            {formatBytes(stats.totalFreedBytes)}
          </Text>
          <Text style={[styles.statSub, { color: theme.textSecondary }]}>
            {stats.totalCleanedFiles} Datei(en) entfernt
          </Text>
        </View>

        <View style={[styles.statBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.statLabel, { color: theme.textSecondary }]}>AKTUELLER CACHE</Text>
          <Text
            style={[
              styles.statValue,
              { color: totalCacheSize > 0 ? theme.danger : theme.success },
            ]}
          >
            {formatBytes(totalCacheSize)}
          </Text>
          <Text style={[styles.statSub, { color: theme.textSecondary }]}>
            {cacheItems.length} Temp-Datei(en)
          </Text>
        </View>
      </View>

      {/* NAVIGATION TABS */}
      <View style={[styles.tabBar, { backgroundColor: theme.cardAlt }]}>
        {[
          { key: 'cleaner', label: '🧹 Cache' },
          { key: 'watchlist', label: `📂 Prüfliste (${watchlist.length})` },
          { key: 'history', label: '🕒 Verlauf' },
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

      {/* HAUPTINHALT JE TAB */}
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {activeTab === 'cleaner' && (
          <View>
            {/* Aktions-Karten */}
            <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.cardTitle, { color: theme.text }]}>System- & App-Cache</Text>
              <Text style={[styles.cardDesc, { color: theme.textSecondary }]}>
                Durchsucht den lokalen Zwischenspeicher nach temporären Dateien, Logs und verwaisten
                Caches.
              </Text>

              <View style={styles.buttonRow}>
                <TouchableOpacity
                  style={[styles.btnSecondary, { backgroundColor: theme.primaryLight }]}
                  onPress={() => scanInternalCache(true)}
                  disabled={isScanning}
                >
                  <Text style={[styles.btnSecondaryText, { color: theme.primary }]}>
                    {isScanning ? 'Scanne...' : '🔍 Neu scannen'}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.btnPrimary,
                    {
                      backgroundColor: cacheItems.length > 0 ? theme.primary : theme.cardAlt,
                    },
                  ]}
                  onPress={cleanAllCache}
                  disabled={cacheItems.length === 0}
                >
                  <Text
                    style={[
                      styles.btnPrimaryText,
                      { color: cacheItems.length > 0 ? '#FFFFFF' : theme.textSecondary },
                    ]}
                  >
                    ✨ Jetzt bereinigen
                  </Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={[styles.demoBtn, { borderColor: theme.border }]}
                onPress={createDummyTempFiles}
              >
                <Text style={[styles.demoBtnText, { color: theme.textSecondary }]}>
                  + Test-Cache-Dateien zum Ausprobieren erzeugen
                </Text>
              </TouchableOpacity>
            </View>

            {/* Liste gefundener Temp-Dateien */}
            <Text style={[styles.sectionHeader, { color: theme.text }]}>
              Gefundene temporäre Dateien ({cacheItems.length})
            </Text>

            {cacheItems.length === 0 ? (
              <View
                style={[
                  styles.emptyBox,
                  { backgroundColor: theme.card, borderColor: theme.border },
                ]}
              >
                <Text style={{ fontSize: 32, marginBottom: 8 }}>✅</Text>
                <Text style={[styles.emptyTitle, { color: theme.text }]}>Alles blitzsauber!</Text>
                <Text style={[styles.emptyDesc, { color: theme.textSecondary }]}>
                  Aktuell befinden sich keine überflüssigen Dateien im App-Cache.
                </Text>
              </View>
            ) : (
              cacheItems.map((file) => (
                <View
                  key={file.id}
                  style={[
                    styles.listItem,
                    { backgroundColor: theme.card, borderColor: theme.border },
                  ]}
                >
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={[styles.itemTitle, { color: theme.text }]} numberOfLines={1}>
                      {file.name}
                    </Text>
                    <Text style={[styles.itemSub, { color: theme.textSecondary }]}>
                      {file.type} • {formatBytes(file.size)}
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: theme.dangerLight }]}>
                    <Text style={[styles.badgeText, { color: theme.danger }]}>Bereit</Text>
                  </View>
                </View>
              ))
            )}
          </View>
        )}

        {activeTab === 'watchlist' && (
          <View>
            <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.cardTitle, { color: theme.text }]}>
                Große Dateien prüfen & verwalten
              </Text>
              <Text style={[styles.cardDesc, { color: theme.textSecondary }]}>
                Wähle Dokumente, Downloads oder Medien vom Gerät aus, um deren Größe zu prüfen und
                sie bei Bedarf aufzuräumen.
              </Text>
              <TouchableOpacity
                style={[styles.btnPrimary, { backgroundColor: theme.primary, marginTop: 12 }]}
                onPress={pickFileForWatchlist}
              >
                <Text style={[styles.btnPrimaryText, { color: '#FFFFFF' }]}>
                  + Datei vom Gerät auswählen
                </Text>
              </TouchableOpacity>
            </View>

            {watchlist.length === 0 ? (
              <View
                style={[
                  styles.emptyBox,
                  { backgroundColor: theme.card, borderColor: theme.border },
                ]}
              >
                <Text style={{ fontSize: 32, marginBottom: 8 }}>📁</Text>
                <Text style={[styles.emptyTitle, { color: theme.text }]}>Keine Dateien gelistet</Text>
                <Text style={[styles.emptyDesc, { color: theme.textSecondary }]}>
                  Füge oben Dateien hinzu, um Speicherfresser im Blick zu behalten.
                </Text>
              </View>
            ) : (
              watchlist.map((item) => (
                <View
                  key={item.id}
                  style={[
                    styles.listItem,
                    { backgroundColor: theme.card, borderColor: theme.border },
                  ]}
                >
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={[styles.itemTitle, { color: theme.text }]} numberOfLines={1}>
                      {item.name}
                    </Text>
                    <Text style={[styles.itemSub, { color: theme.textSecondary }]}>
                      Größe: {formatBytes(item.size)} • {formatDate(item.addedAt)}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={[styles.deleteActionBtn, { backgroundColor: theme.dangerLight }]}
                    onPress={() => removeFromWatchlist(item)}
                  >
                    <Text style={[styles.deleteActionText, { color: theme.danger }]}>Entfernen</Text>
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
                  Durchgeführte Bereinigungen werden hier dauerhaft protokolliert.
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
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: theme.text }]}>{entry.title}</Text>
                    <Text style={[styles.itemSub, { color: theme.textSecondary }]}>
                      {formatDate(entry.timestamp)} • {entry.fileCount} Datei(en)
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
            {/* Modal Header */}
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
              {/* 1. Darstellung / Dark Mode */}
              <Text style={[styles.modalSectionLabel, { color: theme.textSecondary }]}>
                DARSTELLUNG
              </Text>
              <View
                style={[styles.settingCard, { backgroundColor: theme.card, borderColor: theme.border }]}
              >
                <View style={styles.settingRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.settingTitle, { color: theme.text }]}>
                      Dunkelmodus (Dark Mode)
                    </Text>
                    <Text style={[styles.settingDesc, { color: theme.textSecondary }]}>
                      {isDarkMode ? 'Aktiviert (Augenschonend)' : 'Deaktiviert (Standard Hellmodus)'}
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

              {/* 2. Benutzerhandbuch */}
              <Text style={[styles.modalSectionLabel, { color: theme.textSecondary }]}>
                HILFE & ANLEITUNG
              </Text>
              <View
                style={[styles.settingCard, { backgroundColor: theme.card, borderColor: theme.border }]}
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
                      Tippen zum {manualExpanded ? 'Einklappen' : 'Lesen der Anleitung'}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 18, color: theme.primary }}>
                    {manualExpanded ? '▲' : '▼'}
                  </Text>
                </TouchableOpacity>

                {manualExpanded && (
                  <View style={[styles.manualBox, { borderTopColor: theme.border }]}>
                    <Text style={[styles.manualHeading, { color: theme.text }]}>
                      1. Cache-Bereinigung
                    </Text>
                    <Text style={[styles.manualText, { color: theme.textSecondary }]}>
                      Im Tab „Cache“ erkennt die App automatisch temporäre Dateien und
                      Zwischenspeicher-Reste. Mit „Jetzt bereinigen“ werden diese sicher entfernt und
                      dem Gesamtspeicher-Zähler gutgeschrieben.
                    </Text>

                    <Text style={[styles.manualHeading, { color: theme.text }]}>
                      2. Datei-Prüfliste
                    </Text>
                    <Text style={[styles.manualText, { color: theme.textSecondary }]}>
                      Über „Datei vom Gerät auswählen“ können Sie große Dateien (z. B. PDFs, Videos
                      oder Archive) analysieren, deren exakte Dateigröße prüfen und sie gezielt
                      bereinigen.
                    </Text>

                    <Text style={[styles.manualHeading, { color: theme.text }]}>
                      3. Lokale Datenspeicherung
                    </Text>
                    <Text style={[styles.manualText, { color: theme.textSecondary }]}>
                      Alle Statistiken, Verläufe und Design-Einstellungen werden ausschließlich lokal
                      auf Ihrem Gerät gespeichert und bleiben nach dem Schließen der App erhalten.
                    </Text>
                  </View>
                )}
              </View>

              {/* 3. Datenverwaltung */}
              <Text style={[styles.modalSectionLabel, { color: theme.textSecondary }]}>
                DATENVERWALTUNG
              </Text>
              <View
                style={[styles.settingCard, { backgroundColor: theme.card, borderColor: theme.border }]}
              >
                <TouchableOpacity style={styles.settingRow} onPress={resetAllAppData}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.settingTitle, { color: theme.danger }]}>
                      🗑️ App-Daten & Verlauf zurücksetzen
                    </Text>
                    <Text style={[styles.settingDesc, { color: theme.textSecondary }]}>
                      Löscht gespeicherte Statistiken und Protokolle
                    </Text>
                  </View>
                </TouchableOpacity>
              </View>

              {/* 4. Entwicklerinformationen */}
              <Text style={[styles.modalSectionLabel, { color: theme.textSecondary }]}>
                ENTWICKLERINFORMATIONEN
              </Text>
              <View
                style={[styles.settingCard, { backgroundColor: theme.card, borderColor: theme.border }]}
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
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimaryText: {
    fontSize: 14,
    fontWeight: '700',
  },
  btnSecondary: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnSecondaryText: {
    fontSize: 14,
    fontWeight: '700',
  },
  demoBtn: {
    marginTop: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
  },
  demoBtnText: {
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
  deleteActionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  deleteActionText: {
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
