#!/bin/sh
# Builds the app without Android Studio. Needs Ubuntu's aapt, apksigner, zipalign and dalvik-exchange packages.
# FRAMEWORK: an Android framework jar with resources, for example org.robolectric:android-all 14 from Maven Central
# KEYSTORE and KEYPASS: the signing key. It is never in this repository. Updates only install when signed with the same key
set -e
cd "$(dirname "$0")"; O=${OUT:-/tmp/planthub-build}; rm -rf "$O"; mkdir -p "$O/classes"
aapt2 compile --dir res -o "$O/res.zip"
aapt2 link --java "$O/gen" -o "$O/a.apk" -I "$FRAMEWORK" --manifest AndroidManifest.xml "$O/res.zip"
javac -nowarn --release 8 -classpath "$FRAMEWORK" -d "$O/classes" src/shop/designhero/planthub/*.java "$O"/gen/shop/designhero/planthub/R.java
dalvik-exchange --dex --min-sdk-version=26 --output="$O/classes.dex" "$O/classes"
(cd "$O" && zip -q -j a.apk classes.dex && zipalign -f 4 a.apk b.apk)
apksigner sign --v1-signing-enabled false --ks "$KEYSTORE" --ks-pass env:KEYPASS --out "$O/plant-hub.apk" "$O/b.apk"
apksigner verify --verbose --min-sdk-version 26 "$O/plant-hub.apk" | head -4
