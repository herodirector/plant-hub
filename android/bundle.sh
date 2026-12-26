#!/bin/sh
# Builds the upload file for Google Play (an app bundle) without Android Studio.
# TOOLS: folder with aapt2, r8.jar and bundletool.jar. Microsoft's NuGet package Microsoft.Android.Sdk.Linux has all three under tools/
# FRAMEWORK: an Android 16 framework jar, for example org.robolectric:android-all 16 from Maven Central
# KEYSTORE and KEYPASS: the upload key. It is never in this repository. Google Play only accepts updates signed with the same key
set -e
cd "$(dirname "$0")"; O=${OUT:-/tmp/planthub-bundle}; rm -rf "$O"; mkdir -p "$O/classes" "$O/base/manifest" "$O/base/dex"
A="$TOOLS/Linux/aapt2"
"$A" compile --dir res -o "$O/res.zip"
"$A" link --java "$O/gen" --proto-format -o "$O/p.apk" -I "$FRAMEWORK" --manifest AndroidManifest.xml --auto-add-overlay "$O/res.zip"
javac -nowarn --release 8 -classpath "$FRAMEWORK" -d "$O/classes" src/shop/designhero/planthub/*.java "$O"/gen/shop/designhero/planthub/R.java
java -cp "$TOOLS/r8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib "$FRAMEWORK" --lib "$(dirname "$(dirname "$(readlink -f "$(which javac)")")")" --output "$O/base/dex" $(find "$O/classes" -name '*.class')
(cd "$O/base" && unzip -q ../p.apk && mv AndroidManifest.xml manifest/ && zip -q -r ../base.zip .)
java -jar "$TOOLS/bundletool.jar" build-bundle --modules="$O/base.zip" --output="$O/plant-hub.aab"
jarsigner -keystore "$KEYSTORE" -storetype PKCS12 -storepass:env KEYPASS -sigalg SHA256withRSA -digestalg SHA-256 "$O/plant-hub.aab" "${KEYALIAS:-planthub}" >/dev/null
java -jar "$TOOLS/bundletool.jar" validate --bundle="$O/plant-hub.aab" >/dev/null && echo "bundle is valid"
