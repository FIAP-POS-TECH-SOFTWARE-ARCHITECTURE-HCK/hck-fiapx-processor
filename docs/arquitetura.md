# Arquitetura do hck-fiapx-processor

Parte do FIAP X. A visão do sistema inteiro (containers, fluxos, ADRs) está na [visão geral da arquitetura](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/visao-geral.md).

## Responsabilidade

Fazer o trabalho do projeto base fora de qualquer requisição HTTP: para cada vídeo enviado, extrair 1 frame por segundo em PNG, montar o zip no S3 e publicar o resultado. É um worker NestJS sem HTTP público (só `/health` e `/metrics` internos).

## Entradas

| Origem | O quê |
| --- | --- |
| SQS `hck-fiapx-processamento-<env>` | evento `s3:ObjectCreated` do prefixo `uploads/` (um por vídeo) |
| S3 `uploads/<usuarioId>/<videoId>.<ext>` | o vídeo original e a metadata gravada no upload (`email`, `nome`, `nome-arquivo`, `correlacao-id`) |

## Saídas

| Destino | O quê |
| --- | --- |
| S3 `zips/<usuarioId>/<videoId>.zip` | frames `frame_0001.png`… (Deflate), com a metadata `quantidade-frames` |
| SNS `hck-fiapx-eventos-<env>` | `ProcessamentoIniciado`, `VideoProcessado`, `VideoFalhou` |
| S3 | apaga o original ao terminar |

## Decisões locais

- **Um vídeo por pod, KEDA pela fila:** de 0 a 5 pods em homolog e de 1 a 10 em prod, um por mensagem; requests e limites fixos de CPU, memória e disco temporário.
- **Heartbeat:** a visibilidade da mensagem é estendida em 300 s a cada 60 s enquanto o vídeo é processado.
- **Erros do vídeo x erros de infraestrutura:** `FORMATO_INVALIDO`, `SEM_FRAMES`, `ERRO_FFMPEG` e `VIDEO_MUITO_LONGO` viram `VideoFalhou` e a mensagem é apagada; falha de S3, SNS ou disco devolve a mensagem em 30 s, e a terceira entrega vai para a DLQ.
- **Validação antes de extrair:** `ffprobe` confere se há stream de vídeo e se a duração cabe em `DURACAO_MAXIMA_SEGUNDOS` (1800).
- **Zip em streaming** direto para o S3 (upload multipart): não ocupa o disco com o zip e nunca deixa um zip pela metade visível.
- **Idempotência sem banco:** zip completo (com `quantidade-frames`) não é reprocessado, só republicado; os ids de `VideoProcessado` e `VideoFalhou` são UUID v5 de `videoId + tipo`.
- **Desligamento gracioso:** no `SIGTERM`, para de buscar mensagens e espera o vídeo atual (até 15 min, `terminationGracePeriodSeconds: 900`).

ADRs relacionadas: [0005 evento do S3 como gatilho](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/adr/0005-evento-do-s3-como-gatilho.md), [0007 KEDA](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/adr/0007-escala-do-processor-pelo-keda.md), [0008 heartbeat e idempotência](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/adr/0008-heartbeat-e-idempotencia.md).
