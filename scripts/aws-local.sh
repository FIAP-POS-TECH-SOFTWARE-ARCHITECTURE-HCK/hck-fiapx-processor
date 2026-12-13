#!/usr/bin/env bash
# Cria no MiniStack os recursos do contrato (§1 mensageria e §4 bucket) e a tabela de notificações.
# São os mesmos recursos de test/helpers/aws-recursos.ts. Idempotente.
# Uso: npm run aws:local            (MiniStack em http://localhost:4566, de docker-compose.dev.yml)
#      AMBIENTE=local AWS_ENDPOINT_URL=http://localhost:4566 bash scripts/aws-local.sh
# Sem AWS CLI no host, usa o aws de dentro do container do MiniStack (MINISTACK_CONTAINER).
set -euo pipefail
export MSYS_NO_PATHCONV=1

AMBIENTE="${AMBIENTE:-local}"
ENDPOINT="${AWS_ENDPOINT_URL:-http://localhost:4566}"
WEB_ORIGEM="${WEB_ORIGEM:-http://localhost:3000}"
export AWS_REGION="${AWS_REGION:-us-east-1}" AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID:-test}" AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-test}"

if command -v aws >/dev/null 2>&1; then
	awsl() { aws --endpoint-url "$ENDPOINT" --output text "$@"; }
else
	MINISTACK_CONTAINER="${MINISTACK_CONTAINER:-hck-fiapx-dev-ministack-1}"
	awsl() {
		docker exec -e "AWS_REGION=$AWS_REGION" -e "AWS_DEFAULT_REGION=$AWS_REGION" -e "AWS_ACCESS_KEY_ID=$AWS_ACCESS_KEY_ID" -e "AWS_SECRET_ACCESS_KEY=$AWS_SECRET_ACCESS_KEY" "$MINISTACK_CONTAINER" \
			aws --endpoint-url http://localhost:4566 --output text "$@"
	}
fi

log() { echo "[aws-local] $*"; }

CONTA="$(awsl sts get-caller-identity --query Account | tr -d '\r')"
BUCKET="hck-fiapx-videos-${AMBIENTE}-${CONTA}"
TABELA="hck-fiapx-notificacoes-${AMBIENTE}"

criar_topico() { awsl sns create-topic --name "$1" --query TopicArn | tr -d '\r'; }
arn_fila() { awsl sqs get-queue-attributes --queue-url "$1" --attribute-names QueueArn --query Attributes.QueueArn | tr -d '\r'; }

TOPICO_UPLOADS="$(criar_topico "hck-fiapx-uploads-${AMBIENTE}")"
TOPICO_EVENTOS="$(criar_topico "hck-fiapx-eventos-${AMBIENTE}")"
log "tópicos: $TOPICO_UPLOADS $TOPICO_EVENTOS"

awsl sns set-topic-attributes --topic-arn "$TOPICO_UPLOADS" --attribute-name Policy --attribute-value \
	"{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Principal\":{\"Service\":\"s3.amazonaws.com\"},\"Action\":\"sns:Publish\",\"Resource\":\"$TOPICO_UPLOADS\",\"Condition\":{\"ArnLike\":{\"aws:SourceArn\":\"arn:aws:s3:::$BUCKET\"}}}]}" >/dev/null

# criar_fila <nome> <visibilidade> <maxReceiveCount> <espera longa|-> <tópico> <FilterPolicy|->
criar_fila() {
	local nome="hck-fiapx-$1-${AMBIENTE}" visibilidade="$2" max="$3" espera="$4" topico="$5" filtro="$6"
	local dlq_url dlq_arn url arn atributos assinatura_arn
	dlq_url="$(awsl sqs create-queue --queue-name "${nome}-dlq" --attributes MessageRetentionPeriod=1209600 --query QueueUrl | tr -d '\r')"
	dlq_arn="$(arn_fila "$dlq_url")"
	atributos="{\"VisibilityTimeout\":\"$visibilidade\",\"MessageRetentionPeriod\":\"345600\",\"RedrivePolicy\":\"{\\\"deadLetterTargetArn\\\":\\\"$dlq_arn\\\",\\\"maxReceiveCount\\\":$max}\""
	[ "$espera" = "-" ] || atributos="$atributos,\"ReceiveMessageWaitTimeSeconds\":\"$espera\""
	url="$(awsl sqs create-queue --queue-name "$nome" --attributes "$atributos}" --query QueueUrl | tr -d '\r')"
	arn="$(arn_fila "$url")"
	awsl sqs set-queue-attributes --queue-url "$url" --attributes \
		"{\"Policy\":\"{\\\"Version\\\":\\\"2012-10-17\\\",\\\"Statement\\\":[{\\\"Effect\\\":\\\"Allow\\\",\\\"Principal\\\":{\\\"Service\\\":\\\"sns.amazonaws.com\\\"},\\\"Action\\\":\\\"sqs:SendMessage\\\",\\\"Resource\\\":\\\"$arn\\\",\\\"Condition\\\":{\\\"ArnEquals\\\":{\\\"aws:SourceArn\\\":\\\"$topico\\\"}}}]}\"}" >/dev/null
	assinatura_arn="$(awsl sns list-subscriptions-by-topic --topic-arn "$topico" \
		--query "Subscriptions[?Endpoint=='$arn'].SubscriptionArn | [0]" | tr -d '\r')"
	if [ -z "$assinatura_arn" ] || [ "$assinatura_arn" = "None" ]; then
		assinatura_arn="$(awsl sns subscribe --topic-arn "$topico" --protocol sqs --notification-endpoint "$arn" \
			--return-subscription-arn --query SubscriptionArn | tr -d '\r')"
	fi
	awsl sns set-subscription-attributes --subscription-arn "$assinatura_arn" --attribute-name RawMessageDelivery --attribute-value true
	[ "$filtro" = "-" ] || awsl sns set-subscription-attributes --subscription-arn "$assinatura_arn" \
		--attribute-name FilterPolicy --attribute-value "$filtro"
	log "fila: $url (dlq: $dlq_url)"
}

criar_fila processamento 300 3 20 "$TOPICO_UPLOADS" -
criar_fila upload-eventos 60 5 - "$TOPICO_UPLOADS" -
criar_fila video-eventos 60 5 - "$TOPICO_EVENTOS" \
	'{"tipo":["ProcessamentoIniciado","VideoProcessado","VideoFalhou","UsuarioExcluido"],"origem":["processor","auth"]}'
criar_fila notificacao 60 3 - "$TOPICO_EVENTOS" '{"tipo":["VideoFalhou","VideoProcessado"]}'

awsl s3api create-bucket --bucket "$BUCKET" >/dev/null 2>&1 || log "bucket $BUCKET já existe"
awsl s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
	BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
awsl s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration \
	'{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
awsl s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration \
	"{\"CORSRules\":[{\"AllowedMethods\":[\"POST\",\"GET\"],\"AllowedOrigins\":[\"$WEB_ORIGEM\"],\"AllowedHeaders\":[\"*\"],\"ExposeHeaders\":[\"ETag\"]}]}"
awsl s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration \
	'{"Rules":[{"ID":"uploads-2-dias","Status":"Enabled","Filter":{"Prefix":"uploads/"},"Expiration":{"Days":2}},{"ID":"zips-7-dias","Status":"Enabled","Filter":{"Prefix":"zips/"},"Expiration":{"Days":7}}]}' >/dev/null
awsl s3api put-bucket-notification-configuration --bucket "$BUCKET" --notification-configuration \
	"{\"TopicConfigurations\":[{\"Id\":\"uploads\",\"TopicArn\":\"$TOPICO_UPLOADS\",\"Events\":[\"s3:ObjectCreated:*\"],\"Filter\":{\"Key\":{\"FilterRules\":[{\"Name\":\"prefix\",\"Value\":\"uploads/\"}]}}}]}"
log "bucket: $BUCKET"

awsl dynamodb create-table --table-name "$TABELA" --billing-mode PAY_PER_REQUEST \
	--attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S \
	--key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE >/dev/null 2>&1 || log "tabela $TABELA já existe"
log "tabela: $TABELA"
log "pronto"
