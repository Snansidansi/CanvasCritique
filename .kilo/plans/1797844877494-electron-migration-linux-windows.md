# Electron Migration Plan

## Ziel und festgelegter Umfang

- Tauri und den Rust-Desktop-Host vollständig durch Electron ersetzen; die Svelte-/Vite-Oberfläche und die fachliche Anwendungslogik soweit möglich beibehalten.
- Linux x64 als einzelnes AppImage und Windows x64 als NSIS-Setup bereitstellen. Keine .deb-, MSI- oder ARM64-Builds.
- Updates über GitHub Releases und Electron-Updater bereitstellen. Die automatische Prüfung und der Zustimmungsdialog bleiben erhalten; Download und Installation übernimmt Electron nach Zustimmung.
- Vorhandene Tauri-Daten beim ersten Electron-Start automatisch kopieren. Quelldaten nicht löschen.
- Electron sicher betreiben: `contextIsolation: true`, `nodeIntegration: false`, schmale Preload-API, keine direkten Node-Zugriffe im Renderer.

## Umsetzungsschritte

1. **Tauri-Abhängigkeiten und Datenorte inventarisieren**
   - Alle Tauri-Aufrufe erfassen: SQL, Dateisystem, Dialoge, HTTP, Fensterzustand, externe Dateien/URLs, Shutdown-Sync und App-Beenden.
   - Vor der Implementierung die tatsächlichen SQLite- und Medienpfade einer bestehenden Installation auf Linux und Windows verifizieren. Die SQL-Datenbank und Medien verwenden Tauri-Pfade, die nicht zwingend identisch sind.
   - Aktuellen Build mit `npm run build` als Ausgangsprüfung festhalten. Es wurden keine bestehenden Testdateien gefunden; gezielte Tests für Migration und Plattformadapter einplanen.

2. **Electron-Grundgerüst und Paketierung ergänzen**
   - Electron-Main-Prozess und Preload für Vite-Entwicklung und gebauten Renderer einrichten.
   - `electron-builder` für NSIS unter Windows und AppImage unter Linux konfigurieren; Appname, Version, Icons und Anwendungskennung konsistent halten.
   - npm- und Makefile-Skripte für Entwicklung, Plattformpakete und lokale Prüfungen hinzufügen. Build- und Laufzeitpfade so konfigurieren, dass Produktionsbuilds ausschließlich `dist` laden.
   - Fenster initial mit den bestehenden Abmessungen und Resizing-Verhalten erzeugen. Renderer-Navigation auf die lokale App begrenzen und externe URLs explizit über Electron öffnen.

3. **Schmale Plattform-Bridge und Rendereradapter einführen**
   - Eine typisierte Plattform-API im Preload bereitstellen und Zugriffe aus dem Renderer zentral darüber führen. IPC-Handler müssen Aufrufer/Argumente validieren und dürfen keine beliebigen Node-APIs exponieren.
   - Dateidialoge und Dateioperationen für Import, Export, CSV, Medien, Backups und Downloads ersetzen. Dialoge im Main-Prozess öffnen; erlaubte Pfade und Operationen eng begrenzen.
   - Tauri-Pfadfunktionen durch Electron-App-Pfade und plattformneutrale Pfad-/Dateidienste ersetzen.
   - Fensterzustand (Größe, Position, maximiert, Vollbild, Zoom und Monitorvalidierung) über Electron-Fenster-/Display-APIs implementieren.
   - `invoke('open_file')` durch sichere APIs zum Öffnen lokaler Dateien beziehungsweise externer URLs ersetzen.
   - Die aktuelle globale Tauri-HTTP-Umleitung ersetzen: externe Requests für AI, GitHub und WebDAV laufen über einen Main-Prozess-HTTP-Dienst, damit CORS weiterhin umgangen wird. Methode, Header, Body, Status, Response-Header, Fehler und binäre Antworten müssen das bisherige `fetch`-Verhalten abdecken; große Dateiübertragungen testen.

4. **SQLite und Shutdown-Verhalten portieren**
   - `@tauri-apps/plugin-sql` ersetzen. SQLite im Main-Prozess mit einer für Electron gebauten nativen SQLite-Abhängigkeit betreiben und über eine eng begrenzte Datenbank-Bridge zugänglich machen.
   - Bestehende Tabellen, Indizes, PRAGMAs, Migrationen, Transaktionen, Backups und die von `db.ts`, `db/media.ts`, `store.svelte.ts` und `webdav.ts` erwarteten Resultate erhalten. Keine beliebigen SQL-Aufrufe als unbeschränkte IPC-Oberfläche bereitstellen.
   - Schließen des Fensters abfangen, Renderer-Shutdown-Sync und Medienbereinigung auslösen, auf die Antwort warten und danach kontrolliert beenden. Einen Timeout und ein definiertes Verhalten bei Sync-Fehlern oder nicht mehr erreichbarem Renderer implementieren, damit die App nicht dauerhaft hängen bleibt.

5. **Idempotente Tauri-Datenübernahme implementieren**
   - Beim ersten Start bekannte Tauri-Datenorte für Linux und Windows nach der Pfadverifikation prüfen und Datenbank sowie referenzierte Medien in den Electron-`userData`-Bereich kopieren.
   - Quelldaten stets erhalten. Electron-Zieldaten nicht still überschreiben; bei bereits vorhandener Zielinstallation oder widersprüchlichen Dateien einen sicheren, nachvollziehbaren Pfad wählen.
   - Migration versionieren und erst nach erfolgreicher Kopie und Validierung als abgeschlossen markieren. SQLite-Integrität, erforderliche Tabellen und Medienverweise prüfen; partielle oder unterbrochene Migrationen erneut ausführbar machen.
   - Bei fehlender oder ungültiger Quelle keine leere Datenbank still als erfolgreiche Migration präsentieren. Fehler verständlich melden und vorhandene Dateien für Diagnose/Wiederholung erhalten.

6. **Update- und Releaseprozess umstellen**
   - `electron-updater` für GitHub Releases konfigurieren. Windows-NSIS-Updates sowie Linux-AppImage-Updates einschließlich Metadaten und benötigter Artefakte veröffentlichen.
   - Bestehende Update-Einstellungen, automatische Prüfung, manuelle Prüfung, Zustimmungs-/Später-/Version-überspringen-Aktionen und Statusmeldungen beibehalten. Nach Zustimmung Update herunterladen und die Installation beim Neustart beziehungsweise Beenden anwenden.
   - AppImage-Updatefehler (beispielsweise nicht beschreibbare Installationsdatei oder fehlende AppImage-Umgebung) verständlich behandeln und auf die Release-Seite ausweichen.
   - GitHub-Actions-Workflow auf Linux-x64-AppImage und Windows-x64-NSIS-Builds umstellen und beide Artefakte an getaggte Releases anhängen. Signing/Signierzertifikate nicht voraussetzen; falls vorhandene Release-Policies Signierung erfordern, vor dem Rollout separat ergänzen.

7. **Tauri entfernen und Dokumentation aktualisieren**
   - Nach erfolgreicher Portierung alle Tauri-Imports und -Pakete, `src-tauri`, Rust-Buildschritte, Tauri-Konfiguration und veraltete Makefile-/Workflow-Befehle entfernen.
   - README-Build-, Installations-, Update- und Plattformhinweise auf Electron, AppImage und NSIS aktualisieren; keine .deb-/MSI-Anweisungen zurücklassen.

8. **Validierung auf beiden Zielplattformen**
   - Frontend-Build sowie Linux- und Windows-Paketierung in CI ausführen. Native SQLite-Abhängigkeit für die jeweilige Electron-Version und Architektur in den Paketen verifizieren.
   - Auf Linux x64 und Windows x64 jeweils Clean-Install und Upgrade von einer bestehenden Tauri-Version testen: automatische Datenübernahme, Profile/Projekte/Lektionen/Versuche, Medien, Einstellungen und API-Konfiguration.
   - Unterbrochene und wiederholte Migration, bereits vorhandenes Electron-Profil, beschädigte Quelldaten und fehlende Medien testen.
   - Funktions-Smoke-Tests für AI-HTTP-Aufrufe, WebDAV inkl. Authentifizierung und Binärdateien, Dialoge/Import/Export, Backups, CSV, Öffnen externer Dateien, Fensterwiederherstellung und Shutdown-Sync durchführen.
   - Update über Test-Releases plattformübergreifend prüfen: Zustimmung, später/überspringen, Download, Neustart/Installation und Fehlerfallback. Das AppImage aus einer beschreibbaren Benutzerdatei testen.

## Kritische Risiken und Abnahmekriterien

- **Datenverlust:** Pfade müssen anhand realer Tauri-Installationen verifiziert werden; Migration kopiert statt verschiebt und ist wiederholbar. Ein Upgrade darf niemals still mit leerem Profil starten, wenn Quelldaten vorhanden, aber unlesbar sind.
- **Electron-Sicherheit:** Renderer erhält weder Node-Integration noch breite Dateisystem-/Shell-Funktionen. Alle privilegierten Operationen laufen über validierte, begrenzte Preload-/IPC-Methoden.
- **Native SQLite-Paketierung:** Build muss für Electron-ABI und beide Zielplattformen funktionieren; Entwicklungsbuild allein ist kein Nachweis für funktionsfähige Installer.
- **Updates:** GitHub Release muss die von Electron-Updater erwarteten Metadaten/Artefakte enthalten. Linux-Updates sind auf AppImage beschränkt und setzen eine vom Nutzer beschreibbare AppImage-Datei voraus.
- **Abnahme:** Keine Tauri-Laufzeitabhängigkeit verbleibt; Linux-x64-AppImage und Windows-x64-NSIS-Installer starten, behalten den bestehenden Funktionsumfang bei, migrieren vorhandene Daten automatisch und können Updates nach Nutzerzustimmung installieren.
