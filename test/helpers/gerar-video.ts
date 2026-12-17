import { executarComando } from "../../src/processamento/executar-comando";

/** Gera um vídeo de teste (padrão de barras do ffmpeg) com a duração e o tamanho pedidos. */
export async function gerarVideo(caminho: string, opcoes: { duracao: number; tamanho?: string; taxa?: number }): Promise<void> {
	const { duracao, tamanho = "320x240", taxa = 10 } = opcoes;
	const resultado = await executarComando(process.env.FFMPEG_CAMINHO ?? "ffmpeg", [
		"-hide_banner",
		"-loglevel",
		"error",
		"-f",
		"lavfi",
		"-i",
		`testsrc=duration=${duracao}:size=${tamanho}:rate=${taxa}`,
		"-pix_fmt",
		"yuv420p",
		"-y",
		caminho,
	]);
	if (resultado.codigo !== 0) throw new Error(`Falha ao gerar vídeo de teste: ${resultado.stderr}`);
}
