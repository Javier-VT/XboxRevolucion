#!/bin/sh
# Comando de build en Render: marca cada despliegue con una versión única para
# que la caja del local muestre "Nueva versión disponible" automáticamente.
set -e
COMMIT="${RENDER_GIT_COMMIT:-manual}"
SHORT=$(printf '%s' "$COMMIT" | cut -c1-7)
STAMP=$(date -u +%Y%m%d-%H%M)
NOTES=$(sed -n 's/.*"notes": *"\([^"]*\)".*/\1/p' local/manifest.json)
printf '{\n  "version": "%s-%s",\n  "notes": "%s"\n}\n' "$STAMP" "$SHORT" "$NOTES" > local/manifest.json
echo "manifest: $(cat local/manifest.json)"
