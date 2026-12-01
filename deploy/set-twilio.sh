#!/usr/bin/env bash
# Grava as credenciais da Twilio (provedor dos números de envio) no .env da VPS.
#
#   deploy/set-twilio.sh          # staging (/opt/bm-platform)
#   deploy/set-twilio.sh --prod   # produção (/opt/bm-prod)
#
# Onde achar: console da Twilio → página inicial da conta → "Account SID" e "Auth Token" (clique para
# mostrar). O Auth Token também assina os webhooks de voz que a Twilio manda para o painel, por isso
# usamos ele e não uma API Key. O token é pedido sem eco, testado na API da Twilio a partir deste PC
# (pelo stdin do curl, nunca na linha de comando) e enviado à VPS por stdin; não fica no PC nem no repo.
set -euo pipefail
HOST="${VPS_HOST:-bms-vps}"
DIR=/opt/bm-platform
INSTANCE=staging
if [[ "${1:-}" == "--prod" ]]; then
  DIR=/opt/bm-prod
  INSTANCE=prod
  shift
fi

read -r -p 'Account SID (começa com AC): ' SID
[[ "$SID" =~ ^AC[0-9a-f]{32}$ ]] || { echo "Account SID inválido" >&2; exit 2; }
read -r -s -p 'Auth Token (não aparece): ' TOKEN; echo
[[ "$TOKEN" =~ ^[0-9a-f]{32}$ ]] || { echo "Auth Token inválido (32 hex)" >&2; exit 2; }

echo "== testando na API da Twilio"
status="$(printf 'user = "%s:%s"\n' "$SID" "$TOKEN" |
  curl -sS -K - -o /dev/null -w '%{http_code}' "https://api.twilio.com/2010-04-01/Accounts/$SID.json")"
[[ "$status" == 200 ]] || { echo "a Twilio recusou as credenciais (HTTP $status)" >&2; exit 1; }
echo "credenciais OK"

echo "== gravando no $DIR/.env da VPS"
printf 'TWILIO_ACCOUNT_SID=%s\nTWILIO_AUTH_TOKEN=%s\n' "$SID" "$TOKEN" | ssh "$HOST" "DIR='$DIR' bash -c '
  set -euo pipefail; umask 077; ENV=\"\$DIR/.env\"
  while IFS= read -r line; do
    k=\"\${line%%=*}\"; sed -i \"/^\$k=/d\" \"\$ENV\"; printf \"%s\n\" \"\$line\" >> \"\$ENV\"
  done
  chmod 600 \"\$ENV\"; echo \"gravado: \$(grep -c ^TWILIO_ \"\$ENV\") variáveis TWILIO_\"'"
echo "== reiniciando a API com as credenciais novas"
TAG="$(ssh "$HOST" "grep -m1 '^IMAGE_TAG=' $DIR/.env | cut -d= -f2")"
ssh "$HOST" "BM_INSTANCE=$INSTANCE /usr/local/sbin/bm-deploy 'deploy $TAG' </dev/null"
echo "Pronto: o Estoque do painel já mostra a opção de fornecedor Twilio."
