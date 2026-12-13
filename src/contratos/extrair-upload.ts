export type RecordS3 = {
	eventName: string;
	s3: {
		bucket: { name: string };
		object: { key: string; size?: number };
	};
};

export type EventoS3 = { Records: RecordS3[] } | { Event: "s3:TestEvent"; [campo: string]: unknown };

export type UploadRecebido = {
	bucket: string;
	chave: string;
	usuarioId: string;
	videoId: string;
	extensao: string;
	tamanhoBytes: number;
};

export class ChaveUploadInvalida extends Error {
	constructor(public readonly chave: string) {
		super(`Chave de upload fora do padrão: ${chave}`);
		this.name = "ChaveUploadInvalida";
	}
}

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const PADRAO_CHAVE = new RegExp(`^uploads/(${UUID})/(${UUID})\\.(mp4|avi|mov|mkv|wmv|flv|webm)$`);

export function ehEventoDeTesteS3(evento: unknown): boolean {
	return typeof evento === "object" && evento !== null && (evento as { Event?: unknown }).Event === "s3:TestEvent";
}

function decodificarChave(chaveCodificada: string): string {
	try {
		return decodeURIComponent(chaveCodificada.replace(/\+/g, " "));
	} catch {
		throw new ChaveUploadInvalida(chaveCodificada);
	}
}

export function extrairUpload(evento: EventoS3): UploadRecebido[] {
	if (ehEventoDeTesteS3(evento)) {
		return [];
	}
	return (evento as { Records: RecordS3[] }).Records.map((record) => {
		const chave = decodificarChave(record.s3.object.key);
		const partes = PADRAO_CHAVE.exec(chave);
		if (!partes) {
			throw new ChaveUploadInvalida(chave);
		}
		return {
			bucket: record.s3.bucket.name,
			chave,
			usuarioId: partes[1],
			videoId: partes[2],
			extensao: partes[3],
			tamanhoBytes: record.s3.object.size ?? 0,
		};
	});
}
