# Installiert Thesarium unter Windows wie ein Mensch und prüft es: Assistent durchklicken, starten, noch einmal
# starten, deinstallieren. Macht von jedem Schritt ein Bildschirmfoto.
#
#   windows.ps1 -Neu <setup.exe> [-Alt <setup.exe oder .msi von 0.1.2, von der aus aktualisiert wird>]
param([Parameter(Mandatory)][string]$Neu, [string]$Alt)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Win -Name Fenster -MemberDefinition @"
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr eltern, IntPtr nach, string klasse, string titel);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr fenster, System.Text.StringBuilder text, int laenge);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr fenster);
[DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr fenster);
[DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr fenster);
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr fenster, uint nachricht, IntPtr w, IntPtr l);
"@
New-Item -ItemType Directory -Force bilder | Out-Null

# Bis 0.2.4 hieß die App Klarwert. Beim ersten Start ziehen ihre Daten um.
$programm = Join-Path $env:LOCALAPPDATA "Thesarium\thesarium.exe"
$programmAlt = Join-Path $env:LOCALAPPDATA "Klarwert\klarwert.exe"
$daten = Join-Path $env:APPDATA "com.aj.thesarium"
$datenbank = Join-Path $daten "thesarium.db"
$datenbankAlt = Join-Path $env:APPDATA "com.aj.klarwert\klarwert.db"
$script:nummer = 0

function Foto($name) {
  $script:nummer++
  $flaeche = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bild = New-Object System.Drawing.Bitmap $flaeche.Width, $flaeche.Height
  [System.Drawing.Graphics]::FromImage($bild).CopyFromScreen($flaeche.Location, [System.Drawing.Point]::Empty, $flaeche.Size)
  $bild.Save((Join-Path (Resolve-Path bilder) ("{0:d2}-{1}.png" -f $script:nummer, $name)))
}

function Verschluesselt($datei) {
  try {
    $strom = [IO.File]::Open($datei, "Open", "Read", "ReadWrite,Delete")
    $anfang = New-Object byte[] 15
    $gelesen = $strom.Read($anfang, 0, 15)
    $strom.Dispose()
    if ($gelesen -ne 15) { return $null }
    return [Text.Encoding]::ASCII.GetString($anfang) -ne "SQLite format 3"
  } catch { return $null }
}

function Pruefe-Start($name, [bool]$verschluesselt, $datei = $programm, $daten = $datenbank) {
  $prozess = [IO.Path]::GetFileNameWithoutExtension($datei)
  if (-not (Get-Process $prozess -ErrorAction SilentlyContinue)) { Start-Process $datei }
  $fertig = $false
  foreach ($sekunde in 1..60) {
    Start-Sleep 1
    if ((Verschluesselt $daten) -eq $verschluesselt) { $fertig = $true; break }
  }
  Start-Sleep 8
  Foto $name
  $laeuft = Get-Process $prozess -ErrorAction SilentlyContinue
  if (-not $laeuft) { throw "${name}: Thesarium läuft nicht" }
  if (-not $fertig) { throw "${name}: Die Datenbank ist nicht im erwarteten Zustand" }
  if (-not ($laeuft | Where-Object MainWindowHandle -ne 0)) { throw "${name}: Es gibt kein Fenster" }
  taskkill /IM "$prozess.exe" /T /F | Out-Null
  Start-Sleep 3
  Write-Host "✓ ${name}: läuft, Datenbank wie erwartet"
}

function Titel($fenster) {
  $text = New-Object System.Text.StringBuilder 200
  [Win.Fenster]::GetWindowText($fenster, $text, 200) | Out-Null
  return "$text" -replace "&"
}

# Der Knopf, mit dem es im Assistenten weitergeht. „#32770“ heißen unter Windows alle Dialogfenster.
# „Windows Installer“ fragt, ob das alte .msi weg darf.
# [NullString] statt $null: Daraus macht PowerShell einen leeren Text und sucht Knöpfe ohne Beschriftung.
function Finde-Knopf {
  $weiter = "^(Next|Weiter|I Agree|Install|Uninstall|Deinstall|Finish|Fertig|Beenden|Close|Schlie|OK$|Yes$|Ja$)"
  $dialog = [IntPtr]::Zero
  while (($dialog = [Win.Fenster]::FindWindowEx([IntPtr]::Zero, $dialog, "#32770", [NullString]::Value)) -ne [IntPtr]::Zero) {
    if (-not [Win.Fenster]::IsWindowVisible($dialog) -or (Titel $dialog) -notmatch "Thesarium|Windows Installer") { continue }
    $knopf = [IntPtr]::Zero
    while (($knopf = [Win.Fenster]::FindWindowEx($dialog, $knopf, "Button", [NullString]::Value)) -ne [IntPtr]::Zero) {
      if ([Win.Fenster]::IsWindowVisible($knopf) -and [Win.Fenster]::IsWindowEnabled($knopf) -and (Titel $knopf) -match $weiter) {
        Write-Host "  $(Titel $dialog): $(Titel $knopf)"
        return @{ Dialog = $dialog; Knopf = $knopf }
      }
    }
  }
}

# Drückt im Assistenten den jeweils nächsten Knopf und lässt alle Vorauswahlen stehen.
# Direkt über Windows statt per Tastatur, damit andere Fenster nicht dazwischenfunken.
function Klicke-Durch($setup, $name) {
  Start-Process $setup
  foreach ($schritt in 1..20) {
    Start-Sleep 3
    Foto "$name-$schritt"
    if (Get-Process thesarium -ErrorAction SilentlyContinue) { return }
    $knopf = Finde-Knopf
    if ($knopf) { [Win.Fenster]::PostMessage($knopf.Dialog, 0x111, [IntPtr][Win.Fenster]::GetDlgCtrlID($knopf.Knopf), $knopf.Knopf) | Out-Null }
  }
  throw "${name}: Der Assistent ist nicht fertig geworden"
}

# Wie nach einem Download im Browser: Windows merkt sich, dass die Datei aus dem Internet kommt, und warnt.
# Davon gibt es ein Foto, danach geht es weiter wie nach „Trotzdem ausführen“.
Set-Content -Path $Neu -Stream Zone.Identifier -Value "[ZoneTransfer]`r`nZoneId=3"
(New-Object -ComObject Shell.Application).MinimizeAll()
$warnung = Start-Process powershell -ArgumentList "-NoProfile -Command Start-Process '$((Resolve-Path $Neu).Path)'" -PassThru
Start-Sleep 10
Foto "windows-warnung"
taskkill /PID $warnung.Id /T /F 2>&1 | Out-Null
Get-Process smartscreen, (Get-Item $Neu).BaseName -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Unblock-File $Neu
Write-Host "Signatur: $((Get-AuthenticodeSignature $Neu).Status), $([Environment]::OSVersion.VersionString), $env:PROCESSOR_ARCHITECTURE"

$programmMsi = Join-Path $env:ProgramFiles "Klarwert\klarwert.exe"
if ($Alt -like "*.msi") {
  Start-Process msiexec -ArgumentList "/i `"$Alt`" /qn" -Wait
  Pruefe-Start "alte-version" $false $programmMsi $datenbankAlt
} elseif ($Alt) {
  Start-Process $Alt -ArgumentList "/S" -Wait
  Pruefe-Start "alte-version" $false $programmAlt $datenbankAlt
}
if ($Alt) {
  # An diesen 3 MB lässt sich später erkennen, dass die alten Daten den Umstieg überstanden haben.
  python -c "import sqlite3, sys; d = sqlite3.connect(sys.argv[1]); d.execute('create table pruefung (x)'); d.execute('insert into pruefung values (randomblob(3000000))'); d.commit(); d.execute('pragma wal_checkpoint(truncate)')" $datenbankAlt
  if ($LASTEXITCODE -ne 0) { throw "Die alte Datenbank lässt sich nicht öffnen" }
}
Klicke-Durch (Resolve-Path $Neu).Path "assistent"
Pruefe-Start "erster-start" $true
Pruefe-Start "zweiter-start" $true
if ($Alt) {
  $version = (Get-Item $programm).VersionInfo.ProductVersion
  $altes = @($programmMsi, (Split-Path $programmAlt)) | Where-Object { Test-Path $_ } | ForEach-Object { $_; (Get-ChildItem $_ -Recurse).FullName }
  if ($altes) { throw "Die alte Version ist neben der neuen noch installiert: $($altes -join ', ')" }
  if ((Get-Item $datenbank).Length -lt 3000000) { throw "Die Daten der alten Version sind weg" }
  $reste = @($env:APPDATA, $env:LOCALAPPDATA, [Environment]::GetFolderPath("MyDocuments")) |
    ForEach-Object { Get-ChildItem $_ -ErrorAction SilentlyContinue | Where-Object Name -match "klarwert" }
  if ($reste) { throw "Der alte Name ist nach dem Umstieg noch da: $($reste.FullName -join ', ')" }
  Write-Host "✓ Aktualisiert auf $version, die alten Daten sind umgezogen"
}

$weg = Start-Process $programm -ArgumentList "--delete-all-data --yes" -Wait -PassThru
if ($weg.ExitCode -ne 0 -or (Test-Path $daten)) { throw "Das Löschen aller Daten ging schief" }
Start-Process (Join-Path $env:LOCALAPPDATA "Thesarium\uninstall.exe") -ArgumentList "/S" -Wait
Start-Sleep 5
$reste = @($env:APPDATA, $env:LOCALAPPDATA, [Environment]::GetFolderPath("MyDocuments"), [Environment]::GetFolderPath("Desktop"), (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs")) |
  ForEach-Object { Get-ChildItem $_ -ErrorAction SilentlyContinue | Where-Object Name -match "klarwert|thesarium" }
if ($reste) { throw "Nach dem Entfernen bleibt etwas übrig: $($reste.FullName -join ', ')" }
Write-Host "✓ Entfernt, keine Reste"
