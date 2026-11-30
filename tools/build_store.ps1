# Builds the ZIP for the Chrome Web Store: dist\separ-<version>.zip
#   powershell -ExecutionPolicy Bypass -File tools\build_store.ps1
# Packs the folder extension\ plus LICENSE and CREDITS.md. The permission
# "declarativeNetRequestFeedback" is removed: it only works for unpacked
# extensions and would show an extra warning in the store.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$ext = Join-Path $root 'extension'
$manifest = Get-Content (Join-Path $ext 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $manifest.version
$dist = Join-Path $root 'dist'
$zip = Join-Path $dist "separ-$version.zip"
New-Item -ItemType Directory -Force $dist | Out-Null

# Private list -> fingerprints (always fresh, the file is not on GitHub)
py -I (Join-Path $PSScriptRoot 'build_private.py')
if (Test-Path $zip) { Remove-Item $zip -Force }

# Zip with Python: forward slashes in the paths (the Chrome Web Store needs
# them) and the store manifest written directly into the archive.
$py = @"
import json, os, sys, zipfile
ext, root, target = sys.argv[1], sys.argv[2], sys.argv[3]
skip_dirs = {'_metadata'}                      # Chrome's own cache in unpacked extensions
count = 0
with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as z:
    for base, dirs, files in os.walk(ext):
        dirs[:] = [d for d in dirs if d not in skip_dirs]
        for f in files:
            full = os.path.join(base, f)
            name = os.path.relpath(full, ext).replace(os.sep, '/')
            if name == 'manifest.json':
                m = json.load(open(full, encoding='utf-8'))
                m['permissions'] = [p for p in m['permissions'] if p != 'declarativeNetRequestFeedback']
                z.writestr(name, json.dumps(m, indent=2, ensure_ascii=False) + '\n')
            else:
                z.write(full, name)
            count += 1
    for f in ('LICENSE', 'CREDITS.md'):
        z.write(os.path.join(root, f), f)
        count += 1
print(count)
"@
$count = $py | py -I - $ext $root $zip
$sizeMb = [Math]::Round((Get-Item $zip).Length / 1MB, 1)
"Fertig: $zip ($count Dateien, $sizeMb MB)"
