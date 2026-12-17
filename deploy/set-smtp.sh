#!/usr/bin/env bash
# Liga o envio de e-mails (códigos de cadastro e de senha, aprovação da empresa). Pede os dados no
# terminal — a senha sem eco —, grava só no .env da VPS (por stdin, nunca na linha de comando),
# reimplanta e manda um e-mail de teste.
#
# Qualquer provedor SMTP serve (Brevo, Resend, Amazon SES, Zoho...). O domínio do remetente precisa
# de SPF/DKIM no provedor, senão os códigos caem no spam.
#
# Uso: deploy/set-smtp.sh [--prod]
set -euo pipefail
HOST="${VPS_HOST:-bms-vps}"
DIR=/opt/bm-platform
INSTANCE=staging
PROJECT=bm-platform
if [[ "${1:-}" == "--prod" ]]; then
  DIR=/opt/bm-prod; INSTANCE=prod; PROJECT=bm-prod
fi

ask() { local v; read -r -p "$1: " v; printf '%s' "$v"; }
SMTP_HOST="$(ask 'Servidor SMTP (ex.: smtp-relay.brevo.com)')"
[[ "$SMTP_HOST" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "servidor inválido" >&2; exit 2; }
PORT="$(ask 'Porta [587]')"; PORT="${PORT:-587}"
[[ "$PORT" =~ ^[0-9]{2,5}$ ]] || { echo "porta inválida" >&2; exit 2; }
USER_NAME="$(ask 'Usuário SMTP')"
[[ -n "$USER_NAME" ]] || { echo "usuário vazio" >&2; exit 2; }
read -r -s -p 'Senha SMTP (não aparece): ' PASS; echo
[[ -n "$PASS" ]] || { echo "senha vazia" >&2; exit 2; }
FROM="$(ask 'Remetente [Vendra <nao-responda@vendra.comano.com.br>]')"
FROM="${FROM:-Vendra <nao-responda@vendra.comano.com.br>}"
TEST_TO="$(ask 'Mandar um e-mail de teste para (Enter para pular)')"

# usuário e senha vão codificados na URL (podem ter @, : ou /)
enc() { node -e 'process.stdout.write(encodeURIComponent(require("fs").readFileSync(0,"utf8")))'; }
SCHEME=smtp; [[ "$PORT" == 465 ]] && SCHEME=smtps
URL="$SCHEME://$(printf '%s' "$USER_NAME" | enc):$(printf '%s' "$PASS" | enc)@$SMTP_HOST:$PORT"

echo "== gravando no $DIR/.env da VPS"
printf '%s\n' "SMTP_URL=$URL" "MAIL_FROM=$FROM" | ssh "$HOST" "DIR='$DIR' bash -c '
  set -euo pipefail; umask 077; ENV=\"\$DIR/.env\"
  while IFS= read -r line; do
    k=\"\${line%%=*}\"; sed -i \"/^\$k=/d\" \"\$ENV\"; printf \"%s\n\" \"\$line\" >> \"\$ENV\"
  done
  chmod 600 \"\$ENV\"; echo \"variáveis: \$(cut -d= -f1 \"\$ENV\" | tr \"\n\" \" \")\"'"

echo "== reimplantando a versão atual"
TAG="$(ssh "$HOST" "grep -m1 '^IMAGE_TAG=' $DIR/.env | cut -d= -f2")"
ssh "$HOST" "BM_INSTANCE=$INSTANCE /usr/local/sbin/bm-deploy 'deploy $TAG' </dev/null"

if [[ -n "$TEST_TO" ]]; then
  echo "== e-mail de teste para $TEST_TO"
  printf '%s' "$TEST_TO" | ssh "$HOST" "docker exec -i $PROJECT-api-1 node -e '
    const nodemailer = require(\"nodemailer\");
    const to = require(\"fs\").readFileSync(0, \"utf8\").trim();
    nodemailer.createTransport(process.env.SMTP_URL)
      .sendMail({ from: process.env.MAIL_FROM, to, subject: \"Vendra: teste de e-mail\", text: \"O envio de e-mails da Vendra está funcionando.\" })
      .then(() => console.log(\"enviado\"), (e) => { console.error(\"falhou:\", e.message); process.exit(1); });'"
fi
