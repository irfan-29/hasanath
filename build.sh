set -e
AJ=${ANDROID_JAR:?set ANDROID_JAR to an API 36 android.jar}
# The framework resources aapt2 links against. Older aapt2 builds (such as
# Ubuntu's) cannot read the API 35+ resource table, so RES_JAR may point to an
# API 34 android.jar instead: the app uses no resource newer than that, and the
# target SDK is set by --target-sdk-version, not by this file.
RJ=${RES_JAR:-$AJ}
rm -rf build && mkdir -p build/res build/gen build/classes build/dex
aapt2 compile --dir res -o build/res/res.zip
aapt2 link -o build/base.apk -I $RJ --manifest AndroidManifest.xml -A assets --java build/gen build/res/res.zip --min-sdk-version 24 --target-sdk-version 36 --version-code 13 --version-name 1.2.1
javac -source 8 -target 8 -bootclasspath $AJ -classpath $AJ -d build/classes -nowarn -Xlint:-options $(find src build/gen -name "*.java")
dalvik-exchange --dex --min-sdk-version=24 --output=build/dex/classes.dex build/classes
cp build/base.apk build/unsigned.apk && (cd build/dex && zip -q -j ../unsigned.apk classes.dex)
zipalign -f -p 4 build/unsigned.apk build/aligned.apk
