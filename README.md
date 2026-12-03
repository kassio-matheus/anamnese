# Gêminios · Anamnese clínica

MVP do Hack IA++ para gravar consultas, revisar um rascunho de anamnese com acesso ao áudio de origem e localizar informações no histórico do paciente. A interface clínica usa a navegação e as tabelas do Twenty como referência visual. O Twenty é a fonte dos cadastros de pacientes.

## Uso

1. Crie a conta com o código de acesso e informe o tipo do primeiro espaço. Você pode criar outros espaços pelo seletor da barra lateral ou entrar em um espaço com um convite de uso único.
2. Use **Abrir demonstração** na Visão geral para abrir um caso fictício com três vozes, sem precisar de uma chave de API.
3. Em **Configurações → OpenAI**, um administrador pode cadastrar, trocar ou remover a chave daquele espaço e escolher o modelo de texto.
4. Em **Nova consulta**, selecione ou cadastre o paciente, confirme a autorização e grave a consulta, envie um áudio ou cole uma transcrição. A fila continua mesmo se a aba for fechada.
5. Abra o rascunho, corrija seções e papéis e use os marcadores para ouvir os trechos. Os dados cadastrais extraídos exigem confirmação antes de serem gravados no Twenty.
6. Aprove a anamnese para liberar o PDF e disponibilizar os relatórios e as falas para o **Chat do histórico**. O chat pode consultar todo o espaço ou somente um paciente. Sem chave OpenAI, funciona como busca textual com fontes.

O modo com vozes usa `gpt-4o-transcribe-diarize`, com segmentos e marcas de tempo. A OpenAI anunciou sua retirada para 26/02/2027. O modelo pode ser substituído por configuração do ambiente, desde que preserve o formato de segmentos esperado pela integração. O modo simples usa `gpt-transcribe`. O modelo de texto inicial é `gpt-4.1-mini`. A busca combina texto em português e, quando disponíveis, embeddings de `text-embedding-3-small`. Os áudios têm limite de 24 MB por consulta.

## Desenvolvimento local

- Node.js 22.18 ou superior e PostgreSQL.
- Uma instância Twenty e uma chave de API com acesso ao workspace de integração. Para instalar o esquema, o papel da chave precisa permitir alterar a configuração dos objetos.
- Copie `.env.example` para `.env`. Defina `APP_ENCRYPTION_KEY` com `openssl rand -hex 32` e escolha um `ENROLLMENT_CODE`.

```sh
npm ci
npm run crm:setup
npm run build
npm start
```

A aplicação responde na porta 3000. Para desenvolvimento do frontend, execute `npm run dev` e `npm run client` em terminais separados.

## Testes

Depois de instalar as dependências com `npm ci`, rode as duas suítes na pasta do projeto.

```sh
npm test
npm run test:integration
```

O primeiro comando testa as regras clínicas, a autenticação e os links de PDF no histórico. O segundo inicia a API Express em uma porta local e um PostgreSQL temporário em um diretório privado. O teste cria usuários, clínicas e pacientes fictícios, compara o documento retornado com os bytes armazenados e lê seu conteúdo com `pdftotext`. O Twenty é simulado localmente. A suíte dispensa o arquivo `.env` e a chave da OpenAI.

No Fedora, instale as ferramentas de integração com `sudo dnf install postgresql-server poppler-utils`. Rode os testes como seu usuário normal. O PostgreSQL de teste usa um socket próprio e o script remove o diretório temporário ao terminar.

## Railway

O repositório inclui `Dockerfile` e `railway.toml` para o serviço Gêminios. Use `railway up --service Geminios` no projeto vinculado para publicar uma revisão. Configure PostgreSQL persistente, Redis para o Twenty e a imagem oficial do Twenty. O ambiente do hackathon usa a versão `v2.50.1`. Se a primeira inicialização for interrompida depois de criar o esquema `core`, conclua `node dist/command/command run-instance-commands --force --include-slow` no serviço do Twenty antes de iniciar `node dist/main`. Use bancos PostgreSQL separados para o Twenty e o Gêminios. A aplicação usa uma conexão privada para o CRM e mantém a chave do Twenty no servidor. A instalação dos metadados precisa ser executada uma vez no workspace de integração.

Pacientes ficam no objeto nativo **Pacientes**, com campos de identificação, nascimento, contato e observações, com uma lista nativa ajustada para a operação clínica. O token de execução pode usar um papel dedicado com leitura e escrita apenas nesse objeto. O identificador da organização é aplicado como filtro a toda consulta e verificado novamente no retorno do Twenty. O console administrativo do CRM é reservado ao operador da instância e tem visibilidade de todos os cadastros. As organizações e suas equipes usam a interface do Gêminios.

PostgreSQL armazena usuários, sessões, organizações, fila, áudio, transcrições, relatórios e fontes da busca. Chaves OpenAI por organização são protegidas com AES-256-GCM. A demonstração usa dados e áudio sintéticos. A versão experimental se destina a testes com material fictício.
