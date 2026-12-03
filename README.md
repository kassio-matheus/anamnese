# Geminesis · Anamnese clínica

MVP do Hack IA++ para gravar consultas, revisar um rascunho de anamnese com acesso ao áudio de origem e localizar informações no histórico do paciente. A interface clínica usa shadcn/ui. O cadastro básico fica no serviço de CRM, acessado pelo servidor.

## Uso

1. Abra o Geminesis para entrar diretamente na Clínica Geminesis experimental. Um navegador vinculado abre a clínica existente do usuário. Use **Configurações → Acesso da clínica** em um navegador vinculado para gerar um link pessoal de uso único para outro dispositivo. Navegadores sem vínculo abrem uma demonstração separada com espaço próprio. Use dados fictícios na demonstração.
2. Use **Abrir demonstração** na Visão geral para abrir um caso fictício com três vozes, sem precisar de uma chave de API.
3. Em **Configurações → OpenAI**, você pode cadastrar, trocar ou remover a chave daquele espaço e escolher o modelo de texto.
4. Em **Nova consulta**, selecione ou cadastre o paciente, confirme a autorização e grave a consulta, envie um áudio ou cole uma transcrição. No modo com identificação de vozes, você pode anexar amostras consentidas do profissional, do paciente e do acompanhante. Use o roteiro para acompanhar as perguntas e marque trechos durante a gravação para saltar a eles na revisão. O painel flutuante mantém os controles disponíveis enquanto você navega no Geminesis com a aba aberta. Depois de enviar, o processamento continua no servidor.
5. Abra o rascunho e use os marcadores para ouvir os trechos. A transcrição abre no recorte clínico. Use **Transcrição completa** para conferir as falas omitidas da anamnese e restaurar um trecho no rascunho. Selecione a voz ou o papel em cada fala para corrigir a atribuição. Os dados cadastrais extraídos exigem confirmação antes de serem gravados no Twenty.
6. Aprove a anamnese para arquivar o PDF e disponibilizar as fontes revisadas no **Assistente**. O documento pode ser visualizado ou baixado na consulta e no histórico. O assistente consulta todo o espaço ou um paciente selecionado, recebe perguntas digitadas ou gravadas e orienta sobre os recursos da plataforma. O assistente também consulta cadastros recentes, atividade e transcrições ainda em revisão. Ele prepara alterações de cadastro, campos e consultas, que o usuário confere antes da execução. A consulta aprovada preenche os campos personalizados vazios selecionados na revisão.

No **Assistente**, é possível aprovar um rascunho após conferir a prévia, corrigir a atribuição de uma fala, preparar uma consulta com transcrição e exportar arquivos. O chat pode apresentar PDF da anamnese aprovada, imagem PNG do resumo, áudio integral, recortes de até 90 segundos, transcrição clínica em TXT e histórico em CSV. Também aceita até três anexos para análise, com 5 MB por arquivo e 12 MB no total. Os anexos são enviados com a mensagem.


O histórico do **Assistente** salva conversas por usuário e clínica. Abra **Histórico de conversas** para buscar, reabrir, renomear e excluir um chat. Em conversas reabertas, é necessário pedir uma nova prévia para executar propostas pendentes.

O modo com vozes combina os rótulos e horários de `gpt-4o-transcribe-diarize` com a revisão textual do `gpt-transcribe` quando as falas correspondem. O modo simples e o ditado também usam `gpt-transcribe`. A OpenAI marcou a retirada do modelo de diarização para 26/02/2027. O modelo padrão do assistente e da anamnese é `gpt-6.2-sol`, com raciocínio médio. O modelo pode ser selecionado em Configurações. No recorte, falas mistas mostram apenas trechos clínicos literais. As falas inteiras ficam na transcrição completa e os rascunhos existentes podem ser refeitos a partir dela. A busca combina texto em português e, quando disponíveis, embeddings de `text-embedding-3-small`. Os áudios têm limite de 24 MB por consulta.

A IA da demonstração funciona sem cota diária quando `DEMO_OPENAI_API_KEY` está configurada ou quando `DEMO_OPENAI_SOURCE_WORKSPACE` aponta para um espaço com chave. O espaço patrocinador fornece apenas a credencial do provedor. Os visitantes podem gravar e processar consultas, analisar anexos, revisar, aprovar, exportar e consultar os registros do próprio espaço de demonstração. Use dados fictícios.

O administrador do espaço designado também pode publicar uma cópia pontual dos registros fictícios para o hackathon pelo endpoint `POST /api/orgs/:orgId/settings/publish-demo-data`. Ao abrir a plataforma, o visitante acessa uma cópia da edição publicada mais recente, com seus cadastros, consultas, transcrições e áudios. As edições anteriores permanecem disponíveis no seletor lateral da demonstração. Alterações feitas por visitantes pertencem ao espaço em que foram criadas. Em **Configurações → Acesso em outro dispositivo**, o dono de uma demonstração pode criar um link de uso único que abre os mesmos cadastros e consultas em outro navegador. O dispositivo vinculado também mantém sua própria cópia no seletor lateral. Sessões, credenciais e histórico de conversa do administrador ficam no espaço de origem.

## Desenvolvimento local

- Node.js 22.18 ou superior e PostgreSQL. Para recortes de áudio locais, instale o FFmpeg ou indique o caminho em `FFMPEG_PATH`.
- Uma instância Twenty e uma chave de API com acesso ao workspace de integração. Para instalar o esquema, o papel da chave precisa permitir alterar a configuração dos objetos.
- Copie `.env.example` para `.env`. Defina `APP_ENCRYPTION_KEY` com `openssl rand -hex 32` e defina `APP_PUBLIC_URL` com o endereço público da aplicação.

```sh
npm ci
npm run crm:setup
npm run build
npm start
```

A aplicação responde na porta 3000. Para desenvolvimento do frontend, execute `npm run dev` e `npm run client` em terminais separados. Nesse caso, defina `APP_PUBLIC_URL=http://localhost:5173` para as operações da interface de desenvolvimento.

## Railway

O repositório inclui `Dockerfile` e `railway.toml` para o serviço Geminesis. Use `railway up --service Geminios` no projeto vinculado para publicar uma revisão. Configure PostgreSQL persistente, Redis para o Twenty e a imagem oficial do Twenty. O ambiente do hackathon usa a versão `v2.50.1`. Se a primeira inicialização for interrompida depois de criar o esquema `core`, conclua `node dist/command/command run-instance-commands --force --include-slow` no serviço do Twenty antes de iniciar `node dist/main`. Use bancos PostgreSQL separados para o Twenty e o Geminesis. A aplicação usa uma conexão privada para o CRM e mantém a chave do Twenty no servidor. A instalação dos metadados precisa ser executada uma vez no workspace de integração.

Pacientes ficam no objeto nativo **Pacientes**, com campos de identificação, nascimento, contato e observações, com uma lista nativa ajustada para a operação clínica. O token de execução pode usar um papel dedicado com leitura e escrita apenas nesse objeto. O identificador da organização é aplicado como filtro a toda consulta e verificado novamente no retorno do Twenty. Os dados complementares e os valores dos campos personalizados ficam no PostgreSQL, vinculados ao identificador do cadastro e da organização.

PostgreSQL armazena usuários, sessões, organizações, fila, áudio, transcrições, relatórios e fontes da busca. Chaves OpenAI por organização são protegidas com AES-256-GCM. A demonstração usa dados e áudio sintéticos. A versão experimental se destina a testes com material fictício.

As listas de pacientes, consultas, espaços e membros usam pesquisa no servidor e páginas por cursor. As consultas usam índices PostgreSQL, incluindo `pg_trgm` para pesquisa de título e nome. O histórico do assistente prioriza fontes de consultas aprovadas e usa busca textual com reclassificação semântica dos candidatos quando há um paciente selecionado e a API está disponível.
