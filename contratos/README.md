# Contrato de eventos do FIAP X

Esta pasta define os formatos que os serviços do FIAP X trocam por mensageria:

- o **envelope** de todo evento de domínio publicado no tópico `hck-fiapx-eventos-<env>`;
- o **payload** de cada tipo de evento;
- o **evento do S3** que chega nas filas `hck-fiapx-processamento-<env>` e `hck-fiapx-upload-eventos-<env>` quando um vídeo é enviado.

Todos os schemas são JSON Schema 2020-12 e são validados com Ajv nos testes.

## Regra de cópia

A **fonte da verdade é esta pasta no `hck-fiapx-video-service`**, dono do ciclo de vida do vídeo.
`hck-fiapx-auth-service`, `hck-fiapx-processor` e `hck-fiapx-notification-service` têm uma **cópia idêntica** em `contratos/`.
O job `contrato` do CI desses repos compara a cópia com a pasta do video-service (branch `develop`) e falha se houver diferença.

Para mudar o contrato:

1. abra o PR aqui no video-service;
2. depois do merge, copie a pasta sem alterações para os outros três serviços.

Mudança incompatível em um evento exige `versao` nova no envelope e um período em que o consumidor aceita as duas versões.

## Estrutura

```
contratos/
├── README.md
├── tipos.json                       # lista dos tipos de evento
├── schemas/
│   ├── envelope.schema.json         # envelope (additionalProperties: false)
│   ├── s3-evento.schema.json        # ObjectCreated ou s3:TestEvent
│   └── payloads/<Tipo>.schema.json  # payload de cada tipo (additionalProperties: true)
└── exemplos/
    ├── <Tipo>.json                  # envelope completo de cada tipo
    ├── VideoFalhou.esgotou-tentativas.json
    ├── s3-object-created.json
    ├── s3-object-created.encoded.json   # chave URL-encoded
    └── s3-test-event.json
```

## Tipos de evento

| Tipo | Origem | Quando | Payload |
|---|---|---|---|
| `ProcessamentoIniciado` | processor | antes de baixar o vídeo | `videoId`, `usuarioId`, `tentativa` |
| `VideoProcessado` | processor | zip gravado no S3 | `videoId`, `usuarioId`, `chaveZip`, `tamanhoZipBytes` (≥ 1), `quantidadeFrames` (≥ 1), `duracaoProcessamentoMs`, `email`, `nome`, `nomeArquivo` |
| `VideoFalhou` | processor ou video | erro permanente no processamento, ou mensagem na DLQ de processamento | `videoId`, `usuarioId`, `codigo`, `motivo` (≤ 500), `email`, `nome`, `nomeArquivo` |
| `UsuarioExcluido` | auth | conta excluída | `usuarioId` |

Códigos de `VideoFalhou.codigo`: `FORMATO_INVALIDO`, `SEM_FRAMES`, `ERRO_FFMPEG`, `VIDEO_MUITO_LONGO`, `ESGOTOU_TENTATIVAS`.

O envelope não aceita campo extra. O payload aceita, para que um consumidor antigo não rejeite um evento de um produtor mais novo.

## Evento do S3

- A chave do objeto chega **URL-encoded**. `extrairUpload` decodifica a chave antes de extrair `usuarioId` e `videoId` do padrão `uploads/<usuarioId>/<videoId>.<ext>`.
- Chave fora desse padrão lança `ChaveUploadInvalida`. Nesse caso o consumidor loga e apaga a mensagem.
- A AWS envia um `s3:TestEvent` ao configurar a notificação. O consumidor identifica esse evento com `ehEventoDeTesteS3`, apaga e ignora, sem mandar para a DLQ.

## Como validar

```bash
npm install
npm run test:contratos
```

O teste confere que:

- cada exemplo é válido contra o envelope e o payload do seu tipo;
- a lista de `tipos.json`, os schemas de payload e os exemplos batem entre si;
- os eventos do S3 são lidos corretamente.
