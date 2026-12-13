import { CreateTableCommand, DynamoDBClient, ResourceInUseException } from "@aws-sdk/client-dynamodb";
import {
	CreateBucketCommand,
	PutBucketCorsCommand,
	PutBucketEncryptionCommand,
	PutBucketLifecycleConfigurationCommand,
	PutBucketNotificationConfigurationCommand,
	PutPublicAccessBlockCommand,
	S3Client,
} from "@aws-sdk/client-s3";
import {
	CreateTopicCommand,
	ListSubscriptionsByTopicCommand,
	PublishCommand,
	SetSubscriptionAttributesCommand,
	SetTopicAttributesCommand,
	SNSClient,
	SubscribeCommand,
} from "@aws-sdk/client-sns";
import {
	CreateQueueCommand,
	DeleteMessageCommand,
	GetQueueAttributesCommand,
	Message,
	ReceiveMessageCommand,
	SetQueueAttributesCommand,
	SQSClient,
} from "@aws-sdk/client-sqs";
import { GetCallerIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { criarClienteAws } from "../../src/common/aws/criar-cliente-aws";

// Topologia de mensageria e layout do bucket (contrato §1 e §4). Os mesmos recursos de scripts/aws-local.sh.

const QUATRO_DIAS = "345600";
const CATORZE_DIAS = "1209600";

type DefinicaoFila = {
	chave: "processamento" | "uploadEventos" | "videoEventos" | "notificacao";
	nome: string;
	visibilidade: string;
	maxRecebimentos: number;
	esperaLonga?: string;
	topico: "uploads" | "eventos";
	filtro?: Record<string, string[]>;
};

const FILAS: DefinicaoFila[] = [
	{ chave: "processamento", nome: "processamento", visibilidade: "300", maxRecebimentos: 3, esperaLonga: "20", topico: "uploads" },
	{ chave: "uploadEventos", nome: "upload-eventos", visibilidade: "60", maxRecebimentos: 5, topico: "uploads" },
	{
		chave: "videoEventos",
		nome: "video-eventos",
		visibilidade: "60",
		maxRecebimentos: 5,
		topico: "eventos",
		filtro: {
			tipo: ["ProcessamentoIniciado", "VideoProcessado", "VideoFalhou", "UsuarioExcluido"],
			origem: ["processor", "auth"],
		},
	},
	{
		chave: "notificacao",
		nome: "notificacao",
		visibilidade: "60",
		maxRecebimentos: 3,
		topico: "eventos",
		filtro: { tipo: ["VideoFalhou", "VideoProcessado"] },
	},
];

export type RecursosAws = {
	topicos: { uploads: string; eventos: string };
	filas: {
		processamento: string;
		processamentoDlq: string;
		uploadEventos: string;
		uploadEventosDlq: string;
		videoEventos: string;
		videoEventosDlq: string;
		notificacao: string;
		notificacaoDlq: string;
	};
	bucket: string;
	tabelaNotificacoes: string;
};

async function arnDaFila(sqs: SQSClient, url: string): Promise<string> {
	const { Attributes } = await sqs.send(new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ["QueueArn"] }));
	return Attributes!.QueueArn!;
}

const politicaFilaAceitaSns = (filaArn: string, topicoArn: string): string =>
	JSON.stringify({
		Version: "2012-10-17",
		Statement: [
			{
				Effect: "Allow",
				Principal: { Service: "sns.amazonaws.com" },
				Action: "sqs:SendMessage",
				Resource: filaArn,
				Condition: { ArnEquals: { "aws:SourceArn": topicoArn } },
			},
		],
	});

/** Assina a fila no tópico (raw, com FilterPolicy opcional). Se a assinatura já existe, só reaplica os atributos. */
async function assinarFila(sns: SNSClient, topicoArn: string, filaArn: string, filtro?: Record<string, string[]>): Promise<void> {
	const { Subscriptions } = await sns.send(new ListSubscriptionsByTopicCommand({ TopicArn: topicoArn }));
	const existente = Subscriptions?.find((assinatura) => assinatura.Endpoint === filaArn)?.SubscriptionArn;
	const assinaturaArn =
		existente ??
		(await sns.send(new SubscribeCommand({ TopicArn: topicoArn, Protocol: "sqs", Endpoint: filaArn, ReturnSubscriptionArn: true })))
			.SubscriptionArn!;
	const atributos: Record<string, string> = {
		RawMessageDelivery: "true",
		...(filtro ? { FilterPolicy: JSON.stringify(filtro) } : {}),
	};
	for (const [AttributeName, AttributeValue] of Object.entries(atributos)) {
		await sns.send(new SetSubscriptionAttributesCommand({ SubscriptionArn: assinaturaArn, AttributeName, AttributeValue }));
	}
}

/** Cria exatamente os recursos do contrato para o ambiente (`local` no MiniStack). Idempotente. */
export async function criarRecursosAws(env = "local"): Promise<RecursosAws> {
	const sns = criarClienteAws(SNSClient);
	const sqs = criarClienteAws(SQSClient);
	const s3 = criarClienteAws(S3Client);
	const dynamo = criarClienteAws(DynamoDBClient);
	const conta = (await criarClienteAws(STSClient).send(new GetCallerIdentityCommand({}))).Account!;

	const bucket = `hck-fiapx-videos-${env}-${conta}`;
	const tabelaNotificacoes = `hck-fiapx-notificacoes-${env}`;

	const topicos = {
		uploads: (await sns.send(new CreateTopicCommand({ Name: `hck-fiapx-uploads-${env}` }))).TopicArn!,
		eventos: (await sns.send(new CreateTopicCommand({ Name: `hck-fiapx-eventos-${env}` }))).TopicArn!,
	};

	const bucketArn = `arn:aws:s3:::${bucket}`;
	await sns.send(
		new SetTopicAttributesCommand({
			TopicArn: topicos.uploads,
			AttributeName: "Policy",
			AttributeValue: JSON.stringify({
				Version: "2012-10-17",
				Statement: [
					{
						Effect: "Allow",
						Principal: { Service: "s3.amazonaws.com" },
						Action: "sns:Publish",
						Resource: topicos.uploads,
						Condition: { ArnLike: { "aws:SourceArn": bucketArn } },
					},
				],
			}),
		}),
	);

	const filas = {} as RecursosAws["filas"];
	for (const fila of FILAS) {
		const nome = `hck-fiapx-${fila.nome}-${env}`;
		const dlqUrl = (
			await sqs.send(new CreateQueueCommand({ QueueName: `${nome}-dlq`, Attributes: { MessageRetentionPeriod: CATORZE_DIAS } }))
		).QueueUrl!;
		const dlqArn = await arnDaFila(sqs, dlqUrl);
		const url = (
			await sqs.send(
				new CreateQueueCommand({
					QueueName: nome,
					Attributes: {
						VisibilityTimeout: fila.visibilidade,
						MessageRetentionPeriod: QUATRO_DIAS,
						...(fila.esperaLonga ? { ReceiveMessageWaitTimeSeconds: fila.esperaLonga } : {}),
						RedrivePolicy: JSON.stringify({ deadLetterTargetArn: dlqArn, maxReceiveCount: fila.maxRecebimentos }),
					},
				}),
			)
		).QueueUrl!;
		const filaArn = await arnDaFila(sqs, url);
		const topicoArn = topicos[fila.topico];
		await sqs.send(
			new SetQueueAttributesCommand({ QueueUrl: url, Attributes: { Policy: politicaFilaAceitaSns(filaArn, topicoArn) } }),
		);
		await assinarFila(sns, topicoArn, filaArn, fila.filtro);
		filas[fila.chave] = url;
		filas[`${fila.chave}Dlq`] = dlqUrl;
	}

	await s3.send(new CreateBucketCommand({ Bucket: bucket })).catch((erro: { name?: string }) => {
		if (erro.name !== "BucketAlreadyOwnedByYou") throw erro;
	});
	await s3.send(
		new PutPublicAccessBlockCommand({
			Bucket: bucket,
			PublicAccessBlockConfiguration: {
				BlockPublicAcls: true,
				IgnorePublicAcls: true,
				BlockPublicPolicy: true,
				RestrictPublicBuckets: true,
			},
		}),
	);
	await s3.send(
		new PutBucketEncryptionCommand({
			Bucket: bucket,
			ServerSideEncryptionConfiguration: { Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } }] },
		}),
	);
	await s3.send(
		new PutBucketCorsCommand({
			Bucket: bucket,
			CORSConfiguration: {
				CORSRules: [
					{
						AllowedMethods: ["POST", "GET"],
						AllowedOrigins: [process.env.WEB_ORIGEM ?? "http://localhost:3000"],
						AllowedHeaders: ["*"],
						ExposeHeaders: ["ETag"],
					},
				],
			},
		}),
	);
	await s3.send(
		new PutBucketLifecycleConfigurationCommand({
			Bucket: bucket,
			LifecycleConfiguration: {
				Rules: [
					{ ID: "uploads-2-dias", Status: "Enabled", Filter: { Prefix: "uploads/" }, Expiration: { Days: 2 } },
					{ ID: "zips-7-dias", Status: "Enabled", Filter: { Prefix: "zips/" }, Expiration: { Days: 7 } },
				],
			},
		}),
	);
	await s3.send(
		new PutBucketNotificationConfigurationCommand({
			Bucket: bucket,
			NotificationConfiguration: {
				TopicConfigurations: [
					{
						Id: "uploads",
						TopicArn: topicos.uploads,
						Events: ["s3:ObjectCreated:*"],
						Filter: { Key: { FilterRules: [{ Name: "prefix", Value: "uploads/" }] } },
					},
				],
			},
		}),
	);

	await dynamo
		.send(
			new CreateTableCommand({
				TableName: tabelaNotificacoes,
				BillingMode: "PAY_PER_REQUEST",
				AttributeDefinitions: [
					{ AttributeName: "pk", AttributeType: "S" },
					{ AttributeName: "sk", AttributeType: "S" },
				],
				KeySchema: [
					{ AttributeName: "pk", KeyType: "HASH" },
					{ AttributeName: "sk", KeyType: "RANGE" },
				],
			}),
		)
		.catch((erro: unknown) => {
			if (!(erro instanceof ResourceInUseException)) throw erro;
		});

	return { topicos, filas, bucket, tabelaNotificacoes };
}

/**
 * Publica no tópico de uploads o mesmo JSON que o S3 publicaria (exemplo do contrato com a chave e o tamanho dados).
 * Caminho para quando o emulador não dispara a notificação do bucket.
 */
export async function publicarEventoUploadSimulado(topicoArn: string, chave: string, tamanho: number): Promise<void> {
	const exemplo = JSON.parse(readFileSync(join(__dirname, "..", "..", "contratos", "exemplos", "s3-object-created.json"), "utf8"));
	exemplo.Records[0].s3.object.key = chave;
	exemplo.Records[0].s3.object.size = tamanho;
	await criarClienteAws(SNSClient).send(new PublishCommand({ TopicArn: topicoArn, Message: JSON.stringify(exemplo) }));
}

/** Espera até `timeoutMs` por uma mensagem na fila; apaga e devolve a mensagem, ou undefined se não chegou nenhuma. */
export async function receberUma(filaUrl: string, timeoutMs: number): Promise<Message | undefined> {
	const sqs = criarClienteAws(SQSClient);
	const limite = Date.now() + timeoutMs;
	while (Date.now() < limite) {
		const espera = Math.max(0, Math.min(5, Math.floor((limite - Date.now()) / 1000)));
		const { Messages } = await sqs.send(
			new ReceiveMessageCommand({ QueueUrl: filaUrl, MaxNumberOfMessages: 1, WaitTimeSeconds: espera }),
		);
		const mensagem = Messages?.[0];
		if (mensagem) {
			await sqs.send(new DeleteMessageCommand({ QueueUrl: filaUrl, ReceiptHandle: mensagem.ReceiptHandle! }));
			return mensagem;
		}
	}
	return undefined;
}
