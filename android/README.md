# PAT Android 1.0 (initial implementation)

Standalone ARM64 Android 8+ app using the existing PAT HTTP UI and Go backend. Telnet is the supported transport for this version; radio-related controls inherited from PAT are not supported. Configure callsign and Winlink password in PAT settings. Data is stored in private app storage; uninstalling removes it. No background service is provided. The backend listens on a dynamically selected loopback port, not the LAN; loopback is not an authentication boundary against other apps on the same device.

Build on Linux with Go 1.26, JDK 17, Android SDK 35, NDK 28.2.13676358 and Gradle 8.11.1:
```sh
bash android/build-backend.sh
gradle -p android :app:assembleDebug
```
APK: android/app/build/outputs/apk/debug/app-debug.apk. The debug APK is for testing, not a production signed release. Verify startup, settings reload, Telnet send/receive, address book/groups and persistence on a real device before release.
