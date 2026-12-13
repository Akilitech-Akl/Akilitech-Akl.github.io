# Construit l'APK Tuko sans Gradle (aapt2 -> javac -> d8 -> zipalign -> apksigner)
param([string]$Version = '1.0', [int]$Code = 1)
$ErrorActionPreference = 'Stop'
$T = Join-Path $env:LOCALAPPDATA 'KilasikuBuild'
$jdk = (Get-ChildItem "$T\jdk" -Directory | Select-Object -First 1).FullName
$env:JAVA_HOME = $jdk
$bt = "$T\sdk\build-tools\34.0.0"
$jar = "$T\sdk\platforms\android-34\android.jar"
$ks = "$T\tuko.keystore"
$passFile = "$T\tuko.keystore.pass"
$here = $PSScriptRoot
$out = Join-Path $here 'build'
Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$out\res", "$out\gen", "$out\classes", "$out\dex" | Out-Null

# Clé de signature (créée une seule fois, à garder pour les mises à jour)
if (-not (Test-Path $ks)) {
  $pw = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 24 | ForEach-Object { [char]$_ })
  Set-Content -Path $passFile -Value $pw -NoNewline -Encoding ascii
  & "$jdk\bin\keytool.exe" -genkeypair -keystore $ks -alias tuko -keyalg RSA -keysize 2048 -validity 10000 `
    -storepass $pw -keypass $pw -dname "CN=Tuko, O=Akilitech, C=CD" | Out-Null
}
$pw = Get-Content $passFile -Raw

& "$bt\aapt2.exe" compile --dir "$here\res" -o "$out\res\res.zip"
if ($LASTEXITCODE) { throw 'aapt2 compile' }
& "$bt\aapt2.exe" link -o "$out\base.apk" -I $jar --manifest "$here\AndroidManifest.xml" `
  --java "$out\gen" --min-sdk-version 24 --target-sdk-version 34 --version-code $Code --version-name $Version "$out\res\res.zip"
if ($LASTEXITCODE) { throw 'aapt2 link' }

$srcs = @(Get-ChildItem -Recurse "$here\src", "$out\gen" -Filter *.java | ForEach-Object { $_.FullName })
& "$jdk\bin\javac.exe" -encoding UTF-8 --release 11 -classpath $jar -d "$out\classes" @srcs
if ($LASTEXITCODE) { throw 'javac' }
$classes = @(Get-ChildItem -Recurse "$out\classes" -Filter *.class | ForEach-Object { $_.FullName })
& "$bt\d8.bat" --release --min-api 24 --lib $jar --output "$out\dex" @classes
if ($LASTEXITCODE) { throw 'd8' }

Copy-Item "$out\base.apk" "$out\unsigned.apk"
Push-Location "$out\dex"
& "$bt\aapt.exe" add "$out\unsigned.apk" classes.dex | Out-Null
if ($LASTEXITCODE) { throw 'aapt add' }
Pop-Location
& "$bt\zipalign.exe" -f -p 4 "$out\unsigned.apk" "$out\aligned.apk"
if ($LASTEXITCODE) { throw 'zipalign' }
& "$bt\apksigner.bat" sign --ks $ks --ks-key-alias tuko --ks-pass "pass:$pw" --key-pass "pass:$pw" --out "$here\tuko.apk" "$out\aligned.apk"
if ($LASTEXITCODE) { throw 'apksigner' }
& "$bt\apksigner.bat" verify "$here\tuko.apk"
Get-Item "$here\tuko.apk" | Select-Object Name, Length
