#!/usr/bin/env bash
# Compile l'APK de débogage SANS Gradle, uniquement avec les outils du SDK Android (aapt2, javac, d8, apksigner).
# Pratique quand Gradle n'est pas disponible. Sinon : ouvre le dossier android/ dans Android Studio (ou ./gradlew assembleDebug).
# Sortie : android/dist/PokerTraining-debug.apk
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && (pwd -W 2>/dev/null || pwd))"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-${LOCALAPPDATA:-$HOME}/Android/Sdk}}"
[ -d "$SDK" ] || SDK="$HOME/Android/Sdk"
SDK="$(cygpath -m "$SDK" 2>/dev/null || echo "$SDK")"
BT="$(ls -d "$SDK"/build-tools/* | sort -V | tail -1)"
PLAT="$(ls -d "$SDK"/platforms/android-35* 2>/dev/null | sort -V | tail -1)/android.jar"
[ -f "$PLAT" ] || PLAT="$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)/android.jar"
JH="${JAVA_HOME:-/c/Program Files/Android/Android Studio/jbr}"
JAVAC="$JH/bin/javac"; JAR="$JH/bin/jar"
EXE=""; case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) EXE=".exe" ;; esac
AAPT2="$BT/aapt2$EXE"; ZIPALIGN="$BT/zipalign$EXE"
JAVA="$JH/bin/java"
D8() { "$JAVA" -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 "$@"; }
APKSIGNER() { "$JAVA" -jar "$BT/lib/apksigner.jar" "$@"; }
KEYSTORE="${KEYSTORE:-$HOME/.android/debug.keystore}"
KEYSTORE="$(cygpath -m "$KEYSTORE" 2>/dev/null || echo "$KEYSTORE")"

prop() { grep -E "^$1=" "$ROOT/gradle.properties" | head -1 | cut -d= -f2- | tr -d '\r' | sed 's/^[ \t]*//;s/[ \t]*$//'; }
PKG="fr.pokertraining.app"
OUT="$ROOT/build-manual"; DIST="$ROOT/dist"
SRC="$ROOT/app/src/main"

rm -rf "$OUT"; mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex" "$DIST"
export PATH="$JH/bin:$PATH"

echo "1/7 ressources";  "$AAPT2" compile --dir "$SRC/res" -o "$OUT/compiled.zip"
sed "s#<manifest xmlns:android=\"http://schemas.android.com/apk/res/android\">#<manifest xmlns:android=\"http://schemas.android.com/apk/res/android\" package=\"$PKG\">#" "$SRC/AndroidManifest.xml" > "$OUT/AndroidManifest.xml"
echo "2/7 liaison";     "$AAPT2" link -o "$OUT/base.apk" -I "$PLAT" --manifest "$OUT/AndroidManifest.xml" --min-sdk-version 26 --target-sdk-version 35 \
                          --version-code 1 --version-name 1.0 --java "$OUT/gen" "$OUT/compiled.zip"

mkdir -p "$OUT/gen/fr/pokertraining/app"
cat > "$OUT/gen/fr/pokertraining/app/BuildConfig.java" <<JAVA
package $PKG;
public final class BuildConfig {
    public static final boolean DEBUG = true;
    public static final String APPLICATION_ID = "$PKG";
    public static final String VERSION_NAME = "1.0";
    public static final String DEFAULT_SERVER_URL = "$(prop pokerServerUrl)";
    public static final String FEEDBACK_EMAIL = "$(prop feedbackEmail)";
    public static final String FEEDBACK_ENDPOINT = "$(prop feedbackEndpoint)";
    public static final String FEEDBACK_ACCESS_KEY = "$(prop feedbackAccessKey)";
}
JAVA

echo "3/7 compilation Java"
find "$SRC/java" "$OUT/gen" -name '*.java' | sed 's/.*/"&"/' > "$OUT/sources.txt"
"$JAVAC" --release 17 -Xlint:-options -cp "$PLAT" -d "$OUT/classes" @"$OUT/sources.txt"
echo "4/7 dex";         (cd "$OUT/classes" && find . -name '*.class' > "$OUT/classes.txt" && D8 --release --min-api 26 --lib "$PLAT" --output "$OUT/dex" $(cat "$OUT/classes.txt"))
echo "5/7 assemblage";  (cd "$OUT/dex" && "$JAR" uf "$OUT/base.apk" classes.dex)
echo "6/7 alignement";  "$ZIPALIGN" -f -p 4 "$OUT/base.apk" "$OUT/aligned.apk"
echo "7/7 signature";   APKSIGNER sign --ks "$KEYSTORE" --ks-pass pass:android --key-pass pass:android --ks-key-alias androiddebugkey --out "$DIST/PokerTraining-debug.apk" "$OUT/aligned.apk"
APKSIGNER verify "$DIST/PokerTraining-debug.apk" && echo "OK : $DIST/PokerTraining-debug.apk ($(du -h "$DIST/PokerTraining-debug.apk" | cut -f1))"
