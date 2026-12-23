import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { FalhaPermanente, FalhaTransitoria, resumirSaidaErro } from "./erros-processamento";
import { type ExecutarComando, executarComando } from "./executar-comando";

const PADRAO_FRAME = /^frame_\d{4,}\.png$/;

/** Número do frame no nome (`frame_0012.png` → 12): a partir de 10000 frames o nome ganha um dígito, e a ordem de texto erraria. */
const numeroDoFrame = (nome: string): number => Number(nome.slice("frame_".length, -".png".length));

/** Extrai 1 frame por segundo em PNG (`frame_0001.png`, `frame_0002.png`...), a mesma regra do projeto base. */
export class ExtratorFrames {
	constructor(
		private readonly executar: ExecutarComando = executarComando,
		private readonly programa = process.env.FFMPEG_CAMINHO ?? "ffmpeg",
	) {}

	async extrair(entrada: string, dirSaida: string): Promise<{ frames: string[] }> {
		const argumentos = ["-hide_banner", "-loglevel", "error", "-i", entrada, "-vf", "fps=1", "-y", join(dirSaida, "frame_%04d.png")];
		let resultado;
		try {
			resultado = await this.executar(this.programa, argumentos);
		} catch (erro) {
			throw new FalhaTransitoria("ffmpeg indisponível", { cause: erro });
		}
		if (resultado.codigo !== 0) {
			const resumo = resumirSaidaErro(resultado.stderr, [entrada, dirSaida]);
			throw new FalhaPermanente("ERRO_FFMPEG", `Não foi possível extrair os frames do vídeo${resumo ? `: ${resumo}` : "."}`);
		}
		const frames = (await readdir(dirSaida))
			.filter((nome) => PADRAO_FRAME.test(nome))
			.sort((a, b) => numeroDoFrame(a) - numeroDoFrame(b))
			.map((nome) => join(dirSaida, nome));
		return { frames };
	}
}
