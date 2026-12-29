# Senpai Figurinhas API - Documentação Oficial e Guia de Integração Flutter

Esta documentação serve como a **fonte única de verdade** (Single Source of Truth) para o backend Fastify e para a integração com o cliente Flutter, detalhando contratos rigorosos, regras de negócio, ciclo de vida de cotas e estruturas de erro.

---

## 1. Visão Geral da Arquitetura & Infraestrutura

A API Senpai segue os princípios da **Clean Architecture**, organizada em 3 camadas principais:

1. **Router (`src/routes`)**: Validação de rotas com **Zod** (`fastify-type-provider-zod`), hooks de autenticação/permissão e serialização.
2. **Services (`src/services`)**: Regras de negócio, verificação de propriedade, cálculo de cotas e side-effects.
3. **Repositories (`src/repositories`)**: Interação exclusiva com coleções do banco de dados MongoDB.

### Infraestrutura

- **Node.js + Fastify + TypeScript**: Core da API de alta performance e tipagem estrita com Host binding `0.0.0.0` e CORS configurado.
- **MongoDB Atlas**: Banco de dados NoSQL principal.
- **Redis (`ioredis`)**: Cache de alta velocidade para leituras (TTL padrão de 24h), invalidação reativa em mutações e rate limit temporizado de OTP.
- **BullMQ**: Mensageria assíncrona e background workers (`WhatsAppWorker` para mensagens via Baileys/Evolution API e `EmailWorker` para e-mails transacionais com templates HTML responsivos, incluindo códigos OTP, links de recuperação de senha, e-mails de confirmação de segurança com dados de auditoria e notificações de moderação de grupos com links de ação rápida).
- **Resend (`MailerInitializer`)**: Provedor de e-mail transacional via API oficial do Resend integrado ao `EmailWorker` para envio de códigos de verificação OTP, e-mails de recuperação de senha, alertas de segurança, moderação e comunicados, além de processamento de webhooks com verificação criptográfica de assinaturas Svix.
- **Cloudinary**: Upload de mídia e transformação automática de assets (ex: conversão WebP, redimensionamento 256x256 e otimização para ícones de pacotes).
- **JWT (`@fastify/jwt`)**: Autenticação stateless com tokens Bearer contendo payload estrito do usuário.

---

## 2. Convenções Globais & Contratos Base

### 2.1 Padrão de Autenticação

- **Header Obrigatório (Rotas Protegidas):** `Authorization: Bearer <jwt_token>`
- **Payload do Token JWT (`request.user`):**
  - `_id`: `String` (Hex de 24 caracteres do ObjectId)
  - `wa_id`: `String` (Número normalizado no formato internacional com código de país `55`)
  - `name`: `String`
  - `userName`: `String`
  - `email`: `String`
  - `role`: `"user" | "admin" | "moderator"`
  - `accountType`: `"member" | "senpai" | "developer" | "owner" | "partner" | "company"` (Tipo de conta/persona, default `"member"`)
  - `premium`: `boolean` (Define acesso a cotas ilimitadas e recursos VIP)
  - `isNumberVerified`: `boolean`
  - `isEmailVerified`: `boolean` (Indica se o e-mail cadastrado foi autenticado via OTP)
  - `subscription`: `object` contendo `type: "FREE" | "PRO" | "MESTRE"` (Permite validação de plano e cota diretamente em memória sem chamada ao banco de dados)

### 2.2 Estrutura Padronizada de Respostas de Erro

A API possui tratamento centralizado (`error.plugin.ts` e decorators de plugins). O cliente Flutter deve tratar os seguintes status HTTP e formatos:

| Status HTTP               | Código / Contexto                                                                  | Payload Retornado (Exemplo Real)                                                                                                                                                                                                        |
| :------------------------ | :--------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **400 Bad Request**       | Erro de validação Zod nos campos.                                                  | `{"success": false, "message": "Dados de requisição inválidos", "errors": {"pack_name": ["Required"]}}`                                                                                                                                 |
| **400 Bad Request**       | Erro de regra de negócio ou formato de ID.                                         | `{"success": false, "message": "ID do pacote inválido"}`                                                                                                                                                                                |
| **401 Unauthorized**      | Token ausente, inválido ou expirado.                                               | `{"success": false, "message": "Sua sessão expirou ou é inválida. Por favor, faça login novamente."}`                                                                                                                                   |
| **403 Forbidden**         | Cota diária excedida (Plano Free).                                                 | `{"success": false, "code": "QUOTA_EXCEEDED", "message": "Você já usou sua criação grátis de hoje. Volte amanhã ou assine o VIP para criar sem limites!"}`                                                                              |
| **403 Forbidden**         | Cota de armazenamento excedida (`plan_tier: "free" \| "vip_pro" \| "vip_master"`). | `{"success": false, "code": "STORAGE_LIMIT_EXCEEDED", "message": "Limite de armazenamento atingido (500 MB para plano Free)...", "storage": {"used_bytes": 536870912, "limit_bytes": 536870912, "plan_tier": "free", "is_vip": false}}` |
| **403 Forbidden**         | Rate limit do OTP (espera necessária).                                             | `{"success": false, "userExists": true, "retryAfter": 45, "message": "Por favor, aguarde 45 segundos antes de solicitar um novo código."}`                                                                                              |
| **403 Forbidden**         | Falha de permissão / RBAC ou propriedade.                                          | `{"success": false, "message": "Operação não permitida: você não pode excluir arquivos de outro usuário"}`                                                                                                                              |
| **404 Not Found**         | Recurso não localizado no banco de dados.                                          | `{"success": false, "message": "Pacote não encontrado"}`                                                                                                                                                                                |
| **413 Payload Too Large** | Arquivo enviado no upload excede o limite máximo.                                  | `{"success": false, "message": "O arquivo excede o limite máximo permitido de 25 MB."}`                                                                                                                                                 |
| **500 Internal**          | Exceção não tratada no servidor.                                                   | `{"success": false, "message": "Erro interno do servidor"}`                                                                                                                                                                             |

### 2.3 Guia de Integração para Flutter (Dart)

- **MongoDB ObjectId (`_id`, `user_id`, `pack_id`):** Retornados como `String` (hex de 24 chars). No Dart, mapear como `String`.
- **Datas (`createdAt`, `cycle_start`, `created_at`):** Serializadas como strings ISO 8601 UTC. No Dart, fazer o parse via `DateTime.parse(json['createdAt']).toLocal()` para exibição correta no fuso local.
- **Campos Opcionais e Nullable:** Tratar campos que podem vir ausentes ou como `null` usando tipos anuláveis (`String?`, `int?`).
- **Normalização e Variantes de WhatsApp (`wa_id`):** O backend garante a presença do prefixo de país `55` e oferece compatibilidade transparente com números brasileiros cadastrados com ou sem o 9º dígito (12 e 13 dígitos, ex: `551188887777` ou `5511988887777`). As consultas internas utilizam `AuthHelper.getWaIdVariants`, permitindo login, envio de OTP e busca independentemente da variante utilizada.

---

## 3. Endpoints do Sistema

### 3.0 Monitoramento & Liveness (`/health`)

#### `GET /health`

- **Descrição e Regra:** Endpoint público de monitoramento e verificação de saúde da instância (Liveness/Readiness probe para Kubernetes ou Docker Compose).
- **Headers:** Nenhum (Aberto/Público).
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "message": "Server is running",
      "success": true
    }
    ```

---

### 3.1 Autenticação & Identidade (`/auth`, `/me`)

#### `POST /auth/login/otp`

- **Descrição e Regra de Negócio:** Envia código OTP de 6 dígitos via WhatsApp.
  1. **Normalização e Busca por Variantes:** O backend normaliza o número via `AuthHelper.normalizeWaId` (adicionando prefixo `55` apenas para números nacionais brasileiros válidos com DDD nacional e 9º dígito em celulares, preservando números internacionais como Espanha `+34...`, EUA `+1...`, etc.) e localiza a conta utilizando variantes (`AuthHelper.getWaIdVariants`), garantindo que tanto números de 12 quanto de 13 dígitos no Brasil e números internacionais encontrem o cadastro correto. O OTP é registrado sob o `wa_id` canônico normalizado.
  2. **Proteção de Usuário Inativo:** Se a conta estiver com `status: "inactive"`, a API retorna mensagem genérica com `userExists: true` para evitar enumeração de status por terceiros.
  3. **Verificação Premium:** Valida se o usuário é `premium`. Usuários não-premium recebem aviso específico.
  4. **Rate Limit:** Aplica intervalo mínimo de 60 segundos entre envios. Se chamado antes do tempo, retorna `403` com `retryAfter` indicando os segundos restantes.
  5. **TTL:** O código OTP expira em 5 minutos (300 segundos).
- **Request Body:**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `wa_id` | `z.string()` | `String` | Sim | Número do WhatsApp (ex: `"5511999998888"` ou `"11999998888"`). |
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "message": "Código de verificação enviado com sucesso.",
      "expiresIn": 300,
      "retryAfter": 60
    }
    ```
  - `403 Forbidden` (Rate Limit):
    ```json
    {
      "success": false,
      "userExists": true,
      "retryAfter": 45,
      "message": "Por favor, aguarde 45 segundos antes de solicitar um novo código."
    }
    ```
  - `403 Forbidden` (Não Premium ou Inativo):
    ```json
    {
      "success": false,
      "userExists": true,
      "message": "Parece que você ainda não é um usuário premium, cria sua conta ou faça login para continuar."
    }
    ```

#### `POST /auth/login/verify`

- **Descrição e Regra de Negócio:** Valida o código OTP de 6 dígitos e efetua o login.
  - O número `wa_id` é normalizado antes da checagem.
  - Verifica se o usuário está ativo; se inativo, lança erro `"Credenciais inválidas"`.
  - Invalida a chave do OTP no Redis, atualiza `isNumberVerified: true`, atualiza `last_login` para a data atual e emite o token JWT no Header `Authorization`.
- **Request Body:**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `wa_id` | `z.string()` | `String` | Sim | Número do WhatsApp. |
  | `otp` | `z.string()` | `String` | Sim | Código numérico recebido. |
- **Respostas:**
  - `200 OK` (Com header `Authorization: Bearer <token>`):
    ```json
    {
      "success": true,
      "message": "Código validado com sucesso.",
      "user": {
        "_id": "66dec987a123b456c7890123",
        "wa_id": "5511988887777",
        "name": "Pedro",
        "userName": "pedromarques",
        "email": "pedro@email.com",
        "premium": true,
        "role": "user",
        "isNumberVerified": true,
        "isEmailVerified": false,
        "termsAccepted": true,
        "petals_balance": 150,
        "stickers_count": { "static": 10, "dynamic": 2 },
        "createdAt": "2026-09-01T12:00:00.000Z",
        "last_login": "2026-09-09T10:00:00.000Z"
      }
    }
    ```
  - `400 Bad Request` / `500 Internal Error`:
    ```json
    {
      "message": "Código de verificação inválido ou expirado. Solicite um novo código."
    }
    ```

#### `POST /auth/login/loginWithIdentifier`

- **Descrição:** Login clássico com identificador (e-mail ou nome de usuário) e senha com verificação via Bcrypt. O campo `identifier` é normalizado automaticamente (`trim().toLowerCase()`). Emite JWT no header `Authorization`.
- **Request Body:**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `identifier` | `z.string().trim().toLowerCase()` | `String` | Sim | E-mail ou username cadastrado. |
  | `password` | `z.string()` | `String` | Sim | Senha da conta. |
- **Respostas:**
  - `200 OK`: `{"success": true, "message": "Login realizado com sucesso.", "user": { ...User }}` + `Authorization` Header.

#### `POST /auth/register`

- **Descrição:** Cadastro completo inicial de usuário. Realiza hash da senha e validação de unicidade de `wa_id`, `userName` e `email`.
- **Rate Limit por IP (Anti-Abuso):** Limite de no máximo 3 cadastros a cada 24 horas (`MAX_REGISTRATIONS_PER_IP_24H = 3`, janela de 86400s) por endereço IP do cliente (rastreado no Redis sob `ratelimit:register:ip:<ip>`).
- **Request Body (`CreateUserDto`):** `wa_id`, `name`, `userName`, `email`, `password`.
- **Respostas:**
  - `200 OK`: `{"message": "Usuário cadastrado com sucesso.", "user": { ...User }}`
  - `403 Forbidden`:
    - Conta inativa: `{"success": false, "code": "ACCOUNT_INACTIVE", "message": "Esta conta está desativada. Entre em contato com o suporte."}`
  - `409 Conflict`:
    - WhatsApp já cadastrado: `{"success": false, "code": "WA_ID_IN_USE", "message": "Este número de WhatsApp já possui uma conta cadastrada. Tente fazer login."}`
    - E-mail e username em uso: `{"success": false, "code": "EMAIL_AND_USERNAME_IN_USE", "message": "O e-mail e o nome de usuário já estão em uso."}`
    - E-mail já em uso: `{"success": false, "code": "EMAIL_IN_USE", "message": "Este e-mail já está em uso."}`
    - Username já em uso: `{"success": false, "code": "USERNAME_IN_USE", "message": "Este nome de usuário já está em uso."}`
  - `429 Too Many Requests`:
    - Limite de cadastros por IP atingido: `{"success": false, "code": "REGISTRATION_IP_LIMIT_EXCEEDED", "message": "Limite de cadastros por IP atingido. Tente novamente mais tarde."}`

#### `POST /auth/password/recovery`

- **Descrição e Regra de Negócio:** Dispara o fluxo de recuperação de senha por e-mail para usuários cadastrados.
  1. **Normalização e Validação do E-mail:** O payload recebe `email`, que passa por validação com Zod (`z.string().trim().toLowerCase().email()`) e sanitização via `UserHelper.normalizeIdentifier`.
  2. **Verificação de Existência e Status:** O backend localiza o usuário no MongoDB. Se o usuário não existir, estiver com `status: "inactive"` ou não possuir e-mail cadastrado, retorna erro genérico amigável (`"Erro ao tentar redefinir a senha. Tente novamente."`) para evitar enumeração de contas por terceiros.
  3. **Token Criptográfico & TTL:** Gera um token seguro de 40 caracteres hexadecimais (`crypto.randomBytes(20).toString("hex")`) e grava no Redis sob a chave `reset:<token>` associado ao e-mail com tempo de expiração de **10 minutos** (600 segundos).
  4. **Envio Assíncrono via BullMQ & Resend:** Enfileira o e-mail na fila `email`. O `EmailWorker` consome a fila e dispara o template HTML responsivo contendo o link de recuperação: `${PRODUCTION_URL}/pt/reset-password?token=${token}`.
- **Request Body:**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `email` | `z.string().trim().toLowerCase().email()` | `String` | Sim | E-mail da conta a ser recuperada. |
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "E-mail de recuperação enviado com sucesso."
    }
    ```
  - `400 Bad Request` (Validação Zod de e-mail inválido):
    ```json
    {
      "success": false,
      "message": "Dados de requisição inválidos",
      "errors": {
        "email": ["Invalid email"]
      }
    }
    ```
  - `500 Internal / Erro de Regra` (Conta inativa ou não encontrada):
    ```json
    {
      "message": "Erro ao tentar redefinir a senha. Tente novamente."
    }
    ```

#### `POST /auth/reset-password`

- **Descrição e Regra de Negócio:** Redefine a senha da conta utilizando o token criptográfico recebido por e-mail e dispara alerta de segurança.
  1. **Validação do Token no Redis:** Consulta a chave `reset:<token>`. Se o token for inexistente ou estiver expirado (após 10 minutos), rejeita a requisição com erro `"Token inválido ou expirado."`.
  2. **Verificação da Conta:** Localiza a conta vinculada ao e-mail retornado pelo token no Redis e valida se a conta não possui status `inactive`.
  3. **Hash Criptográfico:** Gera novo hash seguro via Bcrypt (`AuthHelper.hashPassword`) com salt rounds adequados antes de salvar no banco de dados.
  4. **Atualização Atômica no MongoDB:** Atualiza o campo `password` do documento do usuário de forma atômica no banco de dados.
  5. **Invalidação Completa de Cache:** Remove a chave temporária `reset:<token>` do Redis e limpa o cache de perfil do usuário (`profile:<userId>` e `profile:username:<userName>`), garantindo que consultas subsequentes não retornem dados desatualizados.
  6. **E-mail de Notificação de Segurança com Auditoria:** Dispara assincronamente um e-mail de alerta (`success-email-template`) confirmando a alteração da senha, contendo detalhes de auditoria: data e horário formatados no Horário de Brasília, endereço IP de origem (com resolução de proxies/CDN), localização geográfica aproximada e dispositivo/navegador identificado pelo `User-Agent`.
- **Request Body:**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `token` | `z.string()` | `String` | Sim | Token de recuperação recebido via link do e-mail. |
  | `password` | `z.string().min(8, "A senha deve ter no mínimo 8 caracteres.")` | `String` | Sim | Nova senha da conta (mínimo 8 caracteres). |
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Senha redefinida com sucesso."
    }
    ```
  - `400 Bad Request` (Falha na validação Zod da senha):
    ```json
    {
      "success": false,
      "message": "Dados de requisição inválidos",
      "errors": {
        "password": ["A senha deve ter no mínimo 8 caracteres."]
      }
    }
    ```
  - `500 Internal / Erro de Regra` (Token expirado/inválido ou conta inativa):
    ```json
    {
      "message": "Token inválido ou expirado."
    }
    ```
    ou
    ```json
    {
      "message": "Conta não encontrada ou inativa."
    }
    ```

#### `GET /me`

- **Descrição:** Retorna a identidade e claims do usuário autenticado diretamente a partir da validação do JWT.
- **Headers:** `Authorization: Bearer <token>`
- **Respostas:**
  - `200 OK`: `{"success": true, "message": "Dados do usuário carregados com sucesso.", "user": { ...JwtPayload }}`

---

### 3.2 Cotas Diárias de Criação (`/creation/quota`)

_(Requer Header `Authorization`)_

O sistema de cotas diárias controla a criação de pacotes e figurinhas para usuários do plano **Free**, incentivando o upgrade para **VIP (PRO/MESTRE)**.

#### Regras de Negócio do Ciclo de Cotas:

1. **Fuso Horário de Reset:** O ciclo diário é baseado no horário de Brasília (UTC-3) e **reinicia todos os dias às 06:00 BRT** (09:00 UTC).
2. **Limite Diário Grátis:** Usuários Free podem criar até **1 pacote** e até **3 figurinhas por dia** (`QuotaHelper.FREE_DAILY_STICKER_LIMIT = 3`).
3. **Bloqueio de Pacote Ativo:** Ao criar ou reservar o primeiro pacote do dia, todas as criações subsequentes daquele dia devem pertencer ao mesmo pacote até que a cota de 3 figurinhas se esgote.
4. **Usuários VIP (`premium: true`):** Possuem cota ilimitada (`isUnlimited: true`), sem restrição de pacote ou limite diário.

#### Regras de Cota de Armazenamento (`Storage Quota`):

> [!NOTE]
> **Atualizado em 07/10/2026:** Limites de armazenamento revisados para suportar 3 tiers de plano (Free: 500 MB, VIP Pro: 3 GB e VIP Mestre: 6 GB). O contrato da resposta de erro `STORAGE_LIMIT_EXCEEDED` passa a adotar a propriedade canônica `plan_tier`.

Além das cotas diárias de criação, a plataforma monitora e limita o consumo total de armazenamento de mídias (`storage_used_bytes`) de cada usuário conforme o tier de plano:

1. **Limite Plano Free:** **500 MB** (`536.870.912` bytes).
2. **Limite Plano VIP Pro (`plan_tier: "vip_pro"`):** **3 GB** (`3.221.225.472` bytes).
3. **Limite Plano VIP Mestre (`plan_tier: "vip_master"`):** **6 GB** (`6.442.450.944` bytes).
4. **PreHandler `checkStorageQuota`:** Intercepta envios de mídia no endpoint `POST /upload`. A resolução do limite é executada em tempo $O(1)$ lendo `request.user.subscription.type` (`"FREE" | "PRO" | "MESTRE"`) diretamente do token JWT decodificado em memória (zero consultas ao banco para identificar plano). Apenas o consumo atual (`storage_used_bytes`) é lido do MongoDB. Se `storage_used_bytes + content_length > limit`, a requisição é barrada antes do stream para o Cloudinary com HTTP `403 Forbidden` (`code: "STORAGE_LIMIT_EXCEEDED"`).
5. **Ciclo de Vida e Sincronização:**
   - O tamanho em bytes da figurinha (`size_bytes`) é persistido e incrementado em `storage_used_bytes` na criação de figurinhas ou pacotes com itens.
   - Ao excluir figurinhas (`DELETE /sticker/:id`) ou pacotes (`DELETE /pack/:id`), o espaço ocupado é decrementado automaticamente da cota do usuário.

#### `GET /creation/quota/`

- **Descrição:** Consulta o status atual da cota diária do usuário.
- **Respostas:**
  - `200 OK` (Usuário Free):
    ```json
    {
      "success": true,
      "quota": {
        "cycleStart": "2026-09-09T09:00:00.000Z",
        "packName": "Memes de Gatinhos",
        "createdStickerCount": 2,
        "isUnlimited": false
      }
    }
    ```
  - `200 OK` (Usuário VIP):
    ```json
    {
      "success": true,
      "quota": {
        "cycleStart": "2026-09-09T09:00:00.000Z",
        "packName": null,
        "createdStickerCount": 0,
        "isUnlimited": true
      }
    }
    ```

#### `POST /creation/quota/reserve-pack`

- **Descrição:** Reserva o nome do pacote que o usuário Free usará no ciclo diário atual antes de concluir o envio dos arquivos.
- **PreHandlers:** `requireVerifiedEmail`, `requireVerifiedNumber`.
- **Request Body:**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Constraints |
  | :--- | :--- | :--- | :--- | :--- |
  | `packName` | `z.string()` | `String` | Sim | `min(1).max(50)` |
- **Respostas:**
  - `200 OK`: `{"success": true, "quota": { ...QuotaSnapshotDto }}`
  - `403 Forbidden`:
    - E-mail não verificado: `{"success": false, "code": "EMAIL_NOT_VERIFIED", "message": "Verifique seu e-mail para criar figurinhas e packs."}`
    - WhatsApp não verificado: `{"success": false, "code": "NUMBER_NOT_VERIFIED", "message": "Verifique seu número de WhatsApp para criar figurinhas e packs."}`
    - Pacote diferente já reservado:
      ```json
      {
        "success": false,
        "code": "QUOTA_EXCEEDED",
        "message": "Sua criação grátis de hoje já está vinculada ao pack \"Memes de Gatinhos\". Você pode continuar nele até completar 3 figurinhas."
      }
      ```

#### `POST /creation/quota/commit`

- **Descrição:** Confirma e incrementa a contagem de figurinhas criadas no ciclo diário do usuário.
- **Request Body:**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Constraints |
  | :--- | :--- | :--- | :--- | :--- |
  | `packName` | `z.string()` | `String` | Sim | `min(1).max(50)` |
  | `stickerCount` | `z.number().int()` | `int` | Sim | `min(1)` |
  | `clientCycleStart` | `z.string()` | `String?` | Não | ISO 8601 opcional para sincronização |
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Cota atualizada com sucesso",
      "quota": {
        "cycleStart": "2026-09-09T09:00:00.000Z",
        "packName": "Memes de Gatinhos",
        "createdStickerCount": 3,
        "isUnlimited": false
      }
    }
    ```
  - `403 Forbidden`: `{"success": false, "code": "QUOTA_EXCEEDED", "message": "..."}`

---

### 3.3 Termos de Uso & Aceite Legal (`/terms`)

_(Requer Header `Authorization`)_

Endpoints para gerenciamento do consentimento legal e termos de serviço do usuário.

#### `POST /terms/` e `PUT /terms/`

- **Descrição:** Registra a aceitação dos termos de uso pelo usuário autenticado. Atualiza `termsAccepted: true` no banco e invalida o cache de perfil no Redis.
- **Request Body (`termsDtoSchema` - opcional):**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `termsAccepted` | `z.boolean()` | `bool?` | Não | Flag de consentimento. |
  | `termsVersion` | `z.string()` | `String?` | Não | Versão dos termos (ex: `"1.2.0"`). |
  | `privacyAcknowledged`| `z.boolean()` | `bool?` | Não | Flag da política de privacidade. |
  | `privacyVersion` | `z.string()` | `String?` | Não | Versão da política. |
  | `legalAcceptedAt` | `z.string()` | `String?` | Não | Timestamp ISO do aceite. |
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Termos aceitos com sucesso",
      "user": { ...User }
    }
    ```

#### `DELETE /terms/`

- **Descrição:** Revoga o consentimento dos termos de uso do usuário logado (`termsAccepted: false`) e invalida o cache do perfil.
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Aceite dos termos removido com sucesso",
      "user": { ...User }
    }
    ```

#### Rotas Alias de Compatibilidade:

- `POST /terms/legal-acceptance` (Equivalente ao `POST /terms/`)
- `PUT /terms/legal-acceptance` (Equivalente ao `PUT /terms/`)
- `DELETE /terms/legal-acceptance` (Equivalente ao `DELETE /terms/`)

---

### 3.4 Pacotes de Figurinhas (`/pack`)

#### `GET /pack/`

- **Descrição & Regras de Negócio:**
  - **Modo Usuário (`?user=<id>`):** Requer autenticação e valida se o usuário requisitante é o proprietário dos pacotes. Retorna array com todos os pacotes do usuário.
  - **Modo Público Paginado:** Lista pacotes com suporte a busca textual, filtro de tags, categoria e **ordenação parametrizada**.
  - **Otimização de Performance (Sticker Previews):** Na listagem paginada, cada pacote retorna apenas **até 4 figurinhas** para preview (`populateStickers(pack, 4)`), diminuindo drasticamente o payload trafegado no app Flutter. Para obter todas as figurinhas de um pacote, deve-se chamar `GET /pack/:id`.
  - **Cache Redis:** O cache de listagem inclui a ordenação na chave: `pack:list:${page}:${limit}:${sort}:${order}` (desativado quando há filtros específicos como busca, categoria, tags ou faixa de figurinhas).
- **Parâmetros de Query:**
  | Parâmetro | Tipo Zod | Tipo Dart | Obrigatório? | Default | Valores Permitidos / Descrição |
  | :--- | :--- | :--- | :--- | :--- | :--- |
  | `user` | `z.string()` | `String?` | Não | — | ID do usuário dono (requer JWT de posse). |
  | `search` | `z.string()` | `String?` | Não | — | Busca case-insensitive em nome, descrição e publisher. |
  | `tags` | `z.union([z.string(), z.array(z.string())])` | `List<String>?` | Não | — | Filtro por tags. |
  | `category` | `packCategoryEnum` | `String?` | Não | — | `"anime"`, `"memes"`, `"reactions"`, `"gaming"`, `"cute"`, `"utility"`, `"other"`. |
  | `sort` | `z.enum([...])` | `String?` | Não | `"recent"` | `"recent"` (data), `"popular"` (downloads + likes), `"downloads"` (mais baixados), `"likes"`. A ordenação usa `_id` como desempate determinístico. |
  | `order` | `z.enum(["asc", "desc"])` | `String?` | Não | `"desc"` | Direção da ordenação (`"desc"` ou `"asc"`). |
  | `min_stickers` | `z.coerce.number().int()` | `int?` | Não | — | Quantidade mínima de figurinhas no pacote (min 1, max 30). |
  | `max_stickers` | `z.coerce.number().int()` | `int?` | Não | — | Quantidade máxima de figurinhas no pacote (min 1, max 30). |
  | `page` | `z.coerce.number().int()` | `int` | Não | `1` | Número da página (mínimo 1). |
  | `limit` | `z.coerce.number().int()` | `int` | Não | `20` | Itens por página (máximo 50). |
- **Respostas:**
  - `200 OK (Público)`:
    ```json
    {
      "success": true,
      "data": {
        "data": [
          {
            "_id": "66dec987a123b456c7890124",
            "user_id": "66dec987a123b456c7890123",
            "pack_name": "Jujutsu Kaisen",
            "description": "Figurinhas do anime",
            "publisher": "pedromarques",
            "category": "anime",
            "tags": ["jujutsu", "gojo"],
            "icon_url": "https://res.cloudinary.com/.../c_fill,w_256,h_256,f_webp,q_auto/...",
            "is_public": true,
            "downloads_count": 120,
            "likes_count": 34,
            "stickers": [
              {
                "_id": "66dec987a123b456c7890125",
                "name": "Gojo Satoru",
                "sticker_url": "https://res.cloudinary.com/.../sticker.webp",
                "type": "static"
              }
            ],
            "created_at": "2026-09-08T15:00:00.000Z",
            "updated_at": "2026-09-08T15:00:00.000Z"
          }
        ],
        "total": 50,
        "page": 1,
        "limit": 20,
        "totalPages": 3
      }
    }
    ```

#### `POST /pack/`

_(Requer Header `Authorization`)_

- **Descrição & Regras de Negócio:**
  1. **PreHandler de E-mail Verificado (`requireVerifiedEmail`):** Exige que o usuário tenha o e-mail verificado (`isEmailVerified === true`). Se não tiver, retorna HTTP `403 Forbidden` (`code: "EMAIL_NOT_VERIFIED"`).
  2. **PreHandler de WhatsApp Verificado (`requireVerifiedNumber`):** Exige que o usuário tenha o número de WhatsApp verificado (`isNumberVerified === true`). Se não tiver, retorna HTTP `403 Forbidden` (`code: "NUMBER_NOT_VERIFIED"`, `message: "Verifique seu número de WhatsApp para criar figurinhas e packs."`).
  3. **PreHandler de Cota Diária:** Executa `checkPackCreationQuota`. Se o usuário for Free e exceder o limite de 1 pacote/dia ou o total de 3 figurinhas/dia, a requisição é barrada com HTTP `403 QUOTA_EXCEEDED`.
  4. **Criação de Figurinhas em Lote Embutidas:** O body aceita a propriedade `stickers: CreateStickerDto[]` (mínimo de 3 e máximo de 30 figurinhas). Um pack nunca pode ser criado com menos de 3 figurinhas (`PACK_MIN_STICKERS`). Todas as figurinhas do lote devem ter o mesmo tipo (`type: "static"` ou `"dynamic"`); misturar tipos retorna erro HTTP `400` (`PACK_TYPE_MISMATCH`). Todas as figurinhas enviadas são criadas e vinculadas ao pacote na mesma operação atômica, incrementando o `stickers_count` do usuário (`static` ou `dynamic`) e acumulando `storage_used_bytes` com base na soma dos `size_bytes` de cada figurinha.
  5. **Geração do `icon_url` (Ícone de Pack no Padrão 96x96):** O `POST /pack/` inicializa `icon_url` com a URL pública da figurinha de capa informada (ou a primeira figurinha). Em segundo plano, o `MediaWorker` converte o ícone através do método `convertToStickerPackIcon` no padrão oficial de 96x96 pixels (animado com loop contínuo se o pacote for dinâmico, ou estático com amostragem inteligente se estático) e atualiza `icon_url` para `packs/:id/icon.webp`, atendendo simultaneamente à exibição no app e à bandeja do WhatsApp.
  6. **Campos Opcionais com Defaults:** `description` é opcional (default `"Sem descrição"`), e `tags` é opcional (default `[]`).
  7. **Registro de Cota:** Grava o consumo da cota em `creation_quotas` para usuários Free.
  8. **Invalidação Reativa de Cache:** Limpa as listagens cacheadas (`pack:list:*`), os pacotes do usuário (`pack:user:<userId>`) e o cache de perfil (`profile:<userId>`).
  9. **Restrição por Limite de Strikes (`MAX_STRIKES = 3`):** Se o usuário possuir 3 ou mais strikes (`user.strikes >= 3`) acumulados por infrações e tentar criar um pacote público (`is_public === true`), a criação é bloqueada com HTTP `403 Forbidden` (`code: 'MAX_STRIKES_REACHED'`). Usuários com limite atingido só podem criar pacotes privados (`is_public: false`).
- **Request Body (`CreatePackDto` + `fit` estendido na rota):**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Default / Constraints | Descrição |
  | :--- | :--- | :--- | :--- | :--- | :--- |
  | `pack_name` | `z.string()` | `String` | Sim | `min(3).max(30)` | Nome do pacote. |
  | `description` | `z.string()` | `String?` | Não | `"Sem descrição"` / `max(100)` | Descrição curta. |
  | `category` | `packCategoryEnum` | `String?` | Não | `"other"` | Categoria do pacote. |
  | `fit` | `stickerFitEnum` | `String` | Sim (default `"fill"`) | `"fill"`, `"cover"`, `"contain"` (default `"fill"`) | Modo de ajuste das imagens das figurinhas para 512x512 enviado à fila de conversão (`MediaQueue`, não persistido no banco). |
  | `tags` | `z.array(z.string())` | `List<String>?` | Não | `[]` / Max 10 tags, cada 2 a 20 chars | Tags descritivas. |
  | `is_public` | `z.boolean()` | `bool?` | Não | `false` | Visibilidade pública. |
  | `icon_url` | `z.url()` | `String?` | Não | Nulo (ou derivado da 1ª figurinha) | URL do ícone do pacote. |
  | `stickers` | `z.array(createStickerDtoSchema)` | `List<CreateStickerDto>` | Sim | `min(3).max(30)` | Array de figurinhas iniciais do pacote (mínimo 3, máximo 30, mesmo tipo). |

- **Respostas:**
  - `201 Created`: `{"success": true, "message": "Pacote criado com sucesso", "pack": { ...StickerPack }}`
  - `403 Forbidden` (Cota excedida):
    ```json
    {
      "success": false,
      "code": "QUOTA_EXCEEDED",
      "message": "Você já usou sua criação grátis de hoje. Volte amanhã ou assine o VIP para criar sem limites!"
    }
    ```
  - `403 Forbidden` (Limite de strikes atingido):
    ```json
    {
      "success": false,
      "code": "MAX_STRIKES_REACHED",
      "message": "Seu perfil atingiu o limite de strikes por infrações e não pode criar nem publicar pacotes públicos."
    }
    ```

#### `GET /pack/stats`

- **Descrição & Regras de Negócio:**
  - Endpoint público que retorna **exclusivamente os contadores numéricos** de pacotes e figurinhas criados na plataforma (`total_packs`, `public_packs`, `private_packs` e `total_stickers`).
  - **Segurança & Privacidade:** O contrato de resposta é validado estritamente via Zod (`packStatsResponseSchema`), garantindo que apenas os 4 números inteiros sejam serializados (sem URLs, nomes, IDs ou dados privados).
  - **Cache Redis:** Resultado cacheado na chave `pack:stats` (TTL de 5 minutos), com invalidação reativa em criações, edições e exclusões de pacotes e figurinhas.
- **Headers:** Nenhum (Aberto/Público).
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "stats": {
        "total_packs": 120,
        "public_packs": 85,
        "private_packs": 35,
        "total_stickers": 1450
      }
    }
    ```

#### `GET /pack/:id`

- **Descrição:** Retorna o pacote detalhado com **todas** as suas figurinhas vinculadas (com cache Redis de 24h).
- **Respostas:**
  - `200 OK`: `{"success": true, "pack": { ...StickerPack, "stickers": [ ...Sticker ] }}`
  - `404 Not Found`: `{"success": false, "message": "Pacote não encontrado"}`

#### `PUT /pack/:id`

_(Requer Header `Authorization`)_

- **Descrição & Regras de Negócio:** Atualiza campos do pacote (`pack_name`, `description`, `category`, `tags`, `icon_url`, `is_public`). Requer que o usuário seja o dono do pacote. Invalida os caches relacionados.
  - **Restrição de Moderação:** Se o pacote possuir denúncias registradas (`reports_count > 0`) ou seu status de moderação não for `'approved'` (`moderation_status === 'pending'`, `'restricted'` ou `'banned'`), qualquer tentativa de atualizar `is_public` para `true` será barrada com HTTP `400 Bad Request`:
    - Caso o status seja `'restricted'`: retorna `code: 'PACK_RESTRICTED_CANNOT_BE_PUBLIC'`.
    - Caso o status seja `'pending'` ou `'banned'`: retorna `code: 'PACK_REPORTED_CANNOT_BE_PUBLIC'`.
  - **Restrição por Limite de Strikes (`MAX_STRIKES = 3`):** Se o usuário tentar atualizar `is_public` para `true` e possuir 3 ou mais strikes (`user.strikes >= 3`), a requisição será barrada com HTTP `403 Forbidden` (`code: 'MAX_STRIKES_REACHED'`).
- **Respostas:**
  - `200 OK`: `{"success": true, "message": "Pacote atualizado com sucesso", "pack": { ...StickerPack }}`
  - `400 Bad Request` (Pacote bloqueado):
    ```json
    {
      "success": false,
      "code": "PACK_RESTRICTED_CANNOT_BE_PUBLIC",
      "message": "Este pacote foi restrito pela moderação e precisa continuar privado. Sua conta não está restrita e você pode seguir usando o pacote normalmente."
    }
    ```
  - `403 Forbidden` (Limite de strikes atingido):
    ```json
    {
      "success": false,
      "code": "MAX_STRIKES_REACHED",
      "message": "Seu perfil atingiu o limite de strikes por infrações e não pode criar nem publicar pacotes públicos."
    }
    ```

#### `DELETE /pack/:id`

_(Requer Header `Authorization`)_

- **Descrição & Regras de Negócio:**
  1. **Validação de Propriedade:** Requer que o usuário seja o proprietário do pacote.
  2. **Exclusão Transacional no Banco:** Deleta o pacote e todas as suas figurinhas associadas no MongoDB (`packRepository.delete`).
  3. **Ajuste de Cotas do Usuário:** Decrementa os contadores de figurinhas (`stickers_count.static` e `stickers_count.dynamic`) e decrementa o armazenamento ocupado (`storage_used_bytes`).
  4. **Limpeza Segura de Mídias:** Aciona a deleção em lote dos assets correspondentes no Cloudinary via `deleteManyQuietly` no `UploadService`, sem blocos `try/catch` silenciosos e sem risco de derrubar a requisição com erros externos de rede.
  5. **Invalidação Reativa de Cache:** Invalida o cache do pacote (`pack:<id>`), listagens (`pack:list:*`), pacotes do usuário (`pack:user:<userId>`), figurinhas do pacote (`stickers:pack:*`) e o cache de perfil do usuário (`profile:<userId>`).
- **Respostas:**
  - `200 OK`: `{"success": true, "message": "Pacote deletado com sucesso"}`

#### `POST /pack/:id/favorite`

_(Requer Header `Authorization`)_

- **Descrição & Regra de Negócio:** Alterna o estado de favorito (Toggle Like) do pacote para o usuário autenticado.
  - Se o usuário já favoritou: remove o favorito da coleção `pack_favorites` e **decrementa atômica e confiavelmente** o contador `likes_count` do pacote (`-1`).
  - Se ainda não favoritou: insere na coleção `pack_favorites` e **incrementa atomicamente** o contador `likes_count` do pacote (`+1`).
  - Invalida o cache do pacote (`pack:${id}`) e todas as listagens cacheadas (`pack:list:*`).
- **Parâmetros / URL:** `:id` (ObjectId do pacote)
- **Respostas:**
  - `200 OK` (Ao favoritar):
    ```json
    {
      "success": true,
      "isFavorite": true,
      "message": "Pacote adicionado aos favoritos"
    }
    ```
  - `200 OK` (Ao desfavoritar):
    ```json
    {
      "success": true,
      "isFavorite": false,
      "message": "Pacote removido dos favoritos"
    }
    ```
  - `404 Not Found`: `{"success": false, "message": "Pacote não encontrado"}`

#### `POST /pack/report`

_(Requer Header `Authorization`)_

- **Descrição & Regras de Negócio:**
  1. Registra a denúncia de um pacote de figurinhas pelo usuário autenticado.
  2. **Política Híbrida de Bloqueio:** Motivos críticos (`child_exploitation` e `adult_content`) ocultam o pacote imediatamente (`is_public = false`, `moderation_status = "pending"`). Demais motivos acumulam até o limiar de 3 denúncias de usuários distintos antes de ocultar preventivamente.
  3. **Prevenção de Duplicidade:** O mesmo usuário não pode denunciar o mesmo pacote mais de uma vez (índice único `{ pack_id: 1, reporter_id: 1 }`).
  4. **Auto-denúncia:** Bloqueada com HTTP `400` (`CANNOT_REPORT_OWN_PACK`).
  5. **Invalidação Reativa de Cache:** Invalida `pack:<id>`, `pack:user:<ownerId>` e `pack:list:*`.
  6. **Notificações Assíncronas:** Enfileira e-mail de alerta para a moderação e notificação de segurança para o criador (apenas na transição de visibilidade pública para privada).
- **Query Parameters (`ReportPackQueryDto`):**
  | Parâmetro | Tipo | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- |
  | `id` | `String` (24 hex) | Sim | ObjectId do pacote denunciado. |
- **Request Body (`ReportPackBodyDto`):**
  | Campo | Tipo | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- |
  | `reason` | `enum` | Sim | Código do motivo: `child_exploitation` (crítico), `adult_content` (crítico), `violence_gore` (crítico), `hate_speech`, `harassment`, `copyright`, `spam_misleading`, `irrelevant_repetitive` (auto-pending), `other`. |
  | `description` | `String?` | Não | Justificativa ou detalhes adicionais (máx. 300 caracteres). |
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Denúncia registrada com sucesso. O pacote foi encaminhado para análise da moderação.",
      "packId": "6ac8c86331f3c8dbdc5ad86a"
    }
    ```
  - `400 Bad Request` (Auto-denúncia): `{"success": false, "code": "CANNOT_REPORT_OWN_PACK", "message": "Você não pode denunciar o seu próprio pacote de figurinhas."}`
  - `404 Not Found`: `{"success": false, "code": "PACK_NOT_FOUND", "message": "Pacote não encontrado"}`
  - `409 Conflict`: `{"success": false, "code": "DUPLICATE_REPORT", "message": "Você já enviou uma denúncia para este pacote anteriormente."}`

---

### 3.5 Figurinhas Individuais (`/sticker`)

_(Requer Header `Authorization` para mutações)_

#### `GET /sticker/`

- **Descrição:** Lista figurinhas de acordo com o query param informado:
  - `?user=<userId>`: Lista figurinhas do usuário autenticado (valida propriedade).
  - `?pack=<packId>`: Lista figurinhas de um pacote específico (com cache Redis `stickers:pack:${packId}`).
  - Sem parâmetros: Lista geral de figurinhas do sistema.
- **Respostas:**
  - `200 OK`: `{"success": true, "stickers": [ ...Sticker ]}`

#### `GET /sticker/:id`

- **Descrição:** Retorna os dados completos de uma figurinha isolada.
- **Respostas:**
  - `200 OK`: `{"success": true, "sticker": { ...Sticker }}`
  - `404 Not Found`: `{"success": false, "message": "Figurinha não encontrada"}`

#### `POST /sticker/:packId`

_(Requer Header `Authorization`)_

- **Descrição & Regras de Negócio:**
  1. **PreHandler de E-mail Verificado (`requireVerifiedEmail`):** Exige que o usuário tenha o e-mail verificado (`isEmailVerified === true`). Se não tiver, retorna HTTP `403 Forbidden` (`code: "EMAIL_NOT_VERIFIED"`).
  2. **PreHandler de WhatsApp Verificado (`requireVerifiedNumber`):** Exige que o usuário tenha o WhatsApp verificado (`isNumberVerified === true`). Se não tiver, retorna HTTP `403 Forbidden` (`code: "NUMBER_NOT_VERIFIED"`, `message: "Verifique seu número de WhatsApp para criar figurinhas e packs."`).
  3. **Validação de Cota:** Executa `checkStickerCreationQuota`. Se o usuário Free já tiver criado 3 figurinhas no ciclo diário, retorna `403 QUOTA_EXCEEDED`.
  4. **Validação de Limite Máximo por Pacote (30 figurinhas):** Verifica a quantidade atual de figurinhas pertencentes ao pacote no banco. Se o pacote já contiver 30 figurinhas, a criação é bloqueada com HTTP `400 Bad Request` (`"O pacote já atingiu o limite máximo permitido de 30 figurinhas."`).
  5. **Validação de Propriedade:** Verifica se o usuário autenticado é o proprietário do pacote.
  6. **Processamento Assíncrono via BullMQ & Sharp:** Se `file_key` for informado (chave temporária no Cloudflare R2 obtida via `/upload/presigned-url`), um job é enfileirado na fila `media`. O `MediaWorker` converte a imagem/animação com Sharp para o padrão WebP estrito (512x512 para stickers e 96x96 com fundo transparente para ícone de pack) e atualiza a figurinha e o pacote diretamente no MongoDB e R2.
  7. **Contador do Usuário e Armazenamento:** Incrementa atômica e persistentemente o contador `stickers_count.static` ou `stickers_count.dynamic` do perfil do usuário e incrementa `storage_used_bytes` caso `size_bytes` seja informado.
  8. **Registro de Cota:** Registra o uso da cota para usuários Free em `creation_quotas`.
  9. **Invalidação Reativa de Cache:** Limpa os caches de figurinhas (`stickers:pack:<packId>`), do pacote (`pack:<packId>`), listagens (`pack:list:*`), pacotes do usuário (`pack:user:<userId>`) e do perfil do usuário (`profile:<userId>`), garantindo sincronização instantânea dos contadores na interface do app.
- **Request Body (`CreateStickerDto` + `fit` estendido na rota):**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Constraints | Descrição |
  | :--- | :--- | :--- | :--- | :--- | :--- |
  | `name` | `z.string()` | `String` | Sim | — | Nome da figurinha. |
  | `author` | `z.string()` | `String` | Sim | — | Autor da figurinha. |
  | `file_key` | `z.string().optional()` | `String?` | Recomendado | — | Chave do arquivo temporário no Cloudflare R2 (para conversão assíncrona). |
  | `cloudinary_id` | `z.string().optional()` | `String?` | Não | — | Identificador legado no Cloudinary (retrocompatibilidade). |
  | `sticker_url` | `z.url()` | `String` | Sim | URL válida | URL da imagem/animação no R2. |
  | `emojis` | `z.array(z.string())` | `List<String>?` | Não | Max 3 emojis / default `[]` | Emojis associados. |
  | `type` | `z.enum(["dynamic", "static"])` | `String` | Sim | `"dynamic"` ou `"static"` | Tipo da figurinha. |
  | `fit` | `stickerFitEnum` | `String` | Sim (default `"fill"`) | `"fill"`, `"cover"`, `"contain"` (default `"fill"`) | Modo de ajuste da imagem para 512x512 enviado à fila de conversão (`MediaQueue`, não persistido no banco; `cover`: preenche e corta; `fill`: estica/preenche toda a área; `contain`: ajusta mantendo proporção com fundo transparente). |
  | `size_bytes` | `z.number().nonnegative()` | `int?` | Não | `>= 0` / default `0` | Tamanho do arquivo em bytes. |
- **Respostas:**
  - `201 Created`: `{"success": true, "message": "Figurinha criada com sucesso", "sticker": { ...Sticker }}`
  - `400 Bad Request` (Limite do pacote atingido):
    ```json
    {
      "success": false,
      "message": "O pacote já atingiu o limite máximo permitido de 30 figurinhas."
    }
    ```
  - `403 Forbidden` (Cota excedida): `{"success": false, "code": "QUOTA_EXCEEDED", "message": "..."}`

#### `PUT /sticker/:id`

_(Requer Header `Authorization`)_

- **Descrição & Regra de Negócio:** Permite ao criador da figurinha atualizar seu nome, autor e emojis vinculados. Valida a posse da figurinha pelo usuário logado e invalida o cache da figurinha e do pacote correspondente.
- **Request Body (`UpdateStickerDto` - estrito):**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Constraints |
  | :--- | :--- | :--- | :--- | :--- |
  | `name` | `z.string()` | `String` | Sim | Nome atualizado. |
  | `author` | `z.string()` | `String` | Sim | Autor atualizado. |
  | `emojis` | `z.array(z.string())` | `List<String>?` | Não | Max 3 emojis. |
- **Respostas:**
  - `200 OK`: `{"success": true, "message": "Figurinha atualizada com sucesso", "sticker": { ...Sticker }}`
  - `403 Forbidden`: `{"success": false, "message": "Operação não permitida..."}`
  - `404 Not Found`: `{"success": false, "message": "Figurinha não encontrada"}`

#### `DELETE /sticker/:id`

_(Requer Header `Authorization`)_

- **Descrição & Regras de Negócio:**
  1. **Validação de Propriedade:** Requer que o usuário autenticado seja o proprietário da figurinha.
  2. **Exclusão no Banco de Dados:** Remove o registro da figurinha no MongoDB via `stickerRepository.delete`.
  3. **Ajuste de Cotas do Usuário:** Decrementa de forma atômica o contador `stickers_count` (estático ou dinâmico) e o armazenamento ocupado `storage_used_bytes`.
  4. **Limpeza Segura no Cloudinary:** Executa a deleção segura do asset via `uploadService.deleteQuietly`, garantindo que a base de dados permaneça íntegra antes da exclusão física na CDN.
  5. **Invalidação Reativa de Cache:** Invalida a figurinha (`sticker:<id>`), as figurinhas do pacote (`stickers:pack:*`), o pacote (`pack:<packId>`), listagens (`pack:list:*`), pacotes do usuário (`pack:user:<userId>`) e o cache de perfil (`profile:<userId>`).
- **Respostas:**
  - `200 OK`: `{"success": true, "message": "Figurinha deletada com sucesso"}`

---

### 3.6 Loja & Transações de Pétalas (`/store`)

#### `GET /store/` e `GET /store/:id`

- **Descrição:** Lista itens cosméticos disponíveis na loja (molduras, emblemas, wallpapers, efeitos, planos VIP) com filtro opcional por `?status=active|inactive|archived`. Cada item possui um `code` semântico único obrigatório (ex: `effect_sakura_real`, `card_style_templo_samurai`, `background_sakura`).
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "items": [
        {
          "_id": "6acfcfc9aca7b528c5e371c7",
          "code": "effect_sakura_real",
          "name": "Sakura Real",
          "type": "effect",
          "price_in_petals": 1500,
          "status": "active"
        }
      ]
    }
    ```

#### `POST /store/:id/purchase`

_(Requer Header `Authorization`)_

- **Descrição & Regras de Negócio:**
  1. Verifica se o item está ativo (`status: "active"`).
  2. Verifica se o usuário já possui o item no seu inventário (impede compras duplicadas).
  3. Compara o saldo de pétalas do usuário (`petals_balance`) com o preço do item (`price_in_petals`).
  4. Executa dedução atômica das pétalas do usuário (`$inc: { petals_balance: -price }`).
  5. Adiciona o item ao inventário (`user_items` collection) e incrementa `purchases_count` na loja.
  6. **Retorno do Novo Saldo e Item com `code`:** Retorna `newBalance` e `item` com `code` diretamente no JSON de resposta, permitindo que o Flutter atualize instantaneamente a interface e o estado local sem disparar novas requisições.
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Item adquirido com sucesso",
      "code": "card_style_coracoes_brilhantes",
      "name": "Corações Brilhantes",
      "price_in_petals": 780,
      "newBalance": 250,
      "item": {
        "code": "card_style_coracoes_brilhantes",
        "name": "Corações Brilhantes",
        "price_in_petals": 780
      }
    }
    ```
  - `400 Bad Request` (Saldo insuficiente ou item já adquirido):
    ```json
    {
      "success": false,
      "message": "Saldo de pétalas insuficiente para realizar a compra"
    }
    ```

---

### 3.7 Inventário (`/inventory`)

_(Requer Header `Authorization`)_

#### `GET /inventory/`

- **Descrição:** Retorna a lista completa de itens cosméticos adquiridos pelo usuário logado, ordenados do mais recente para o mais antigo (com cache Redis invalidado automaticamente a cada nova compra).
- **Respostas:**
  - `200 OK`: `{"success": true, "items": [ ...InventoryItem ]}`

---

### 3.8 Perfil do Usuário (`/profile`)

_(Todas as rotas exigem Header `Authorization`)_

#### `GET /profile/`

- **Descrição:** Retorna os dados completos do perfil autenticado, incluindo saldo de pétalas, contadores de stickers, status VIP (`premium`), datas de assinatura (`subscription`) e consentimento de termos (`termsAccepted`).
- **Respostas:**
  - `200 OK`: `{"success": true, "profile": { ...User }}`

#### `GET /profile/:username`

- **Descrição:** Retorna o perfil público (sanitizado) de outro usuário pelo nome de usuário (`userName`). Possui cache Redis de 24h (`profile:username:<userName>`).
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "profile": {
        "name": "Pedro",
        "userName": "pedromarques",
        "avatar_url": "https://...",
        "banner_url": "https://...",
        "bio": "Criador de figurinhas e fã de animes",
        "isVerifiedCreator": true,
        "createdAt": "2026-09-01T12:00:00.000Z",
        "role": "user",
        "accountType": "creator",
        "equipped_cosmetics": {
          "card_style": "card_style_neon",
          "effect": "effect_none",
          "background": "background_default"
        }
      }
    }
    ```

#### `GET /profile/:username/social-summary`

- **Descrição:** Retorna o sumário social dinâmico do usuário informado pelo seu `userName`: contadores de seguidores (`followers_count`), seguindo (`following_count`) e o indicador de relacionamento (`is_following`) com o usuário autenticado na requisição.
- **Cache Redis:** `social:summary:<targetUserId>` com TTL de 60 segundos para os contadores. O status `is_following` é checado em tempo real para o requisitante autenticado.
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "social": {
        "followers_count": 128,
        "following_count": 42,
        "is_following": true
      }
    }
    ```
  - `404 Not Found`:
    ```json
    {
      "success": false,
      "code": "USER_NOT_FOUND",
      "message": "Usuário não encontrado"
    }
    ```

#### `POST /profile/:username/follow`

- **Descrição:** Permite ao usuário autenticado seguir o criador especificado por `userName`.
- **Validações:** Rejeita se o criador não existir (`404 USER_NOT_FOUND`) ou se o usuário tentar seguir a si mesmo (`400 CANNOT_FOLLOW_SELF`).
- **Invalidação de Cache:** Invalida instantaneamente os sumários sociais em cache do seguidor e do seguido.
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Você começou a seguir @pedromarques",
      "is_following": true,
      "followers_count": 129,
      "following_count": 42
    }
    ```
  - `400 Bad Request`:
    ```json
    {
      "success": false,
      "code": "CANNOT_FOLLOW_SELF",
      "message": "Você não pode seguir a si mesmo"
    }
    ```

#### `DELETE /profile/:username/follow`

- **Descrição:** Permite ao usuário autenticado deixar de seguir o criador especificado por `userName`.
- **Validações:** Rejeita se o criador não existir (`404 USER_NOT_FOUND`) ou se tentar desseguir a si mesmo (`400 CANNOT_UNFOLLOW_SELF`).
- **Invalidação de Cache:** Invalida instantaneamente os sumários sociais em cache do seguidor e do seguido.
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Você deixou de seguir @pedromarques",
      "is_following": false,
      "followers_count": 128,
      "following_count": 42
    }
    ```

#### `PATCH /profile/complete-registration`

- **Descrição:** Permite finalizar o cadastro de um usuário após login inicial via OTP.
- **Request Body (`CompleteRegistrationDto`):** `name`, `userName`, `email`, `password`.

#### `PUT /profile/`

- **Descrição:** Atualiza dados cadastrais e preferências do perfil do próprio usuário autenticado (`UpdateUserDto`). A alteração de cosméticos equipados é realizada exclusivamente via `PATCH /profile/cosmetics`, e a alteração de e-mail é realizada exclusivamente com confirmação via `POST /profile/email/code/verify`.
- **Campos Aceitos (`UpdateUserDto` - Parciais e flexíveis):**
  | Campo | Tipo Zod | Tipo Dart | Constraints / Descrição |
  | :--- | :--- | :--- | :--- |
  | `name` | `z.string()` | `String?` | Nome do usuário. |
  | `userName` | `z.string()` | `String?` | Nome de usuário único (letras minúsculas/sem espaços). |
  | `bio` | `z.string()` | `String?` | Biografia do usuário (máximo 120 caracteres, aceita `null` para limpar). |
  | `avatar_url` | `z.string()` | `String?` | URL do avatar hospedado (aceita `null` para limpar). |
  | `banner_url` | `z.string()` | `String?` | URL do banner do perfil (aceita `null` para limpar). |
  | `preferred_payment` | `z.string()` | `String?` | Identificador de pagamento preferencial (aceita `null` para limpar). |
- **Invalidação de Cache & Segurança:** Invalida automaticamente `profile:<userId>` e `profile:username:<userName>`.
- **Respostas:**
  - `200 OK`: `{"success": true, "message": "Perfil atualizado com sucesso", "profile": { ...User }}`

#### `PATCH /profile/cosmetics`

- **Descrição:** Endpoint dedicado para equipar ou atualizar cosméticos (`card_style`, `effect`, `background`) de forma rápida e atômica, sem passar por validações de e-mail, username ou outros campos do perfil.
- **Request Body (`UpdateEquippedCosmeticsDto`):**
  | Campo | Tipo Zod | Tipo Dart | Constraints / Descrição |
  | :--- | :--- | :--- | :--- |
  | `card_style` | `z.string().optional()` | `String?` | Código do estilo de card equipado (ex: `"card_style_templo_samurai"`). |
  | `effect` | `z.string().optional()` | `String?` | Código do efeito equipado (ex: `"effect_sakura_real"`). |
  | `background` | `z.string().optional()` | `String?` | Código do fundo equipado (ex: `"background_sakura"`). |
- **Invalidação de Cache:** Invalida automaticamente as chaves `profile:<userId>` e `profile:username:<userName>` no Redis.
- **Respostas:**
  - `200 OK`: `{"success": true, "message": "Cosméticos atualizados com sucesso", "profile": { ...User }}`

#### `DELETE /profile/`

- **Descrição:** Desativa o perfil do usuário autenticado (soft-delete: `status = "inactive"`, define `deletedAt`).

#### `POST /profile/email/code/send`

- **Descrição e Regra de Negócio:** Dispara o envio de um código de verificação OTP de 6 dígitos para o endereço de e-mail informado. Disponível para **qualquer usuário autenticado** (não requer plano Premium).
  1. **Enfileiramento Assíncrono:** O envio é processado via fila `email` no **BullMQ**, consumida pelo `EmailWorker` com template HTML responsivo estilizado.
  2. **Verificação de Conta Ativa:** Identifica o usuário logado (`request.user._id`) e bloqueia solicitações caso a conta possua status `inactive`.
  3. **Disponibilidade Geral:** Não há restrição de assinatura (plano Free e VIP têm acesso igual à verificação de identidade por e-mail).
  4. **Rate Limit:** Aplica intervalo mínimo de 60 segundos entre disparos para o mesmo e-mail. Se chamado antes do tempo, retorna `403 Forbidden` com `retryAfter` indicando os segundos restantes para reenvio.
  5. **TTL:** O código OTP expira em 5 minutos (300 segundos).
- **Request Body:**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `email` | `z.string().trim().toLowerCase().email()` | `String` | Sim | E-mail do usuário a receber o código OTP. |
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Código enviado para o seu e-mail",
      "expiresIn": 300,
      "retryAfter": 60
    }
    ```
  - `403 Forbidden` (Rate Limit):
    ```json
    {
      "success": false,
      "userExists": true,
      "retryAfter": 45,
      "message": "Por favor, aguarde 45 segundos antes de solicitar um novo código."
    }
    ```

#### `POST /profile/email/code/verify`

- **Descrição e Regra de Negócio:** Valida o código OTP de 6 dígitos e confirma o e-mail da conta do usuário autenticado.
  1. **Validação do Código:** Compara o código informado com o token armazenado no Redis via `OtpService.verifyOtp`. Lança erro caso o código seja inválido ou já tenha expirado.
  2. **Atualização no Banco de Dados:** Atualiza o usuário com `isEmailVerified: true` de forma atômica no MongoDB.
  3. **Invalidação de Cache Automática:** Remove imediatamente as chaves de cache de perfil no Redis (`profile:<userId>` e `profile:username:<userName>`), garantindo que a próxima consulta a `GET /profile/` retorne o status atualizado sem inconsistências de cache.
- **Request Body:**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `email` | `z.string().trim().toLowerCase().email()` | `String` | Sim | E-mail validado. |
  | `code` | `z.string().length(6)` | `String` | Sim | Código numérico de 6 dígitos recebido por e-mail. |
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "E-mail verificado com sucesso!"
    }
    ```
  - `400 Bad Request` / `500 Internal Error`:
    ```json
    {
      "message": "Código de verificação inválido ou expirado. Solicite um novo código."
    }
    ```

#### `POST /profile/phone/code/send`

- **Descrição e Regra de Negócio:** Dispara o envio de um código de verificação OTP de 6 dígitos via WhatsApp para o número informado ou para o número já associado à conta do usuário autenticado.
  1. **Enfileiramento Assíncrono via WhatsApp:** O envio é processado via fila `whatsapp` no **BullMQ**, consumida pelo `WhatsAppWorker` utilizando o template oficial `senpai_login_code`.
  2. **Anti-Reciclagem de Números:** Verifica se o número (considerando variações com/sem o 9º dígito no Brasil) já pertence a outra conta ativa com `isNumberVerified: true`. Se pertencer, bloqueia o envio com HTTP `403 Forbidden` (`code: "PHONE_ALREADY_VERIFIED_OTHER_ACCOUNT"`).
  3. **Rate Limit:** Aplica intervalo mínimo de 60 segundos entre disparos para o mesmo número de WhatsApp. Se chamado antes do tempo, retorna `403 Forbidden` com `retryAfter` indicando os segundos restantes para reenvio.
  4. **TTL:** O código OTP expira em 5 minutos (300 segundos).
- **Request Body:**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `wa_id` | `z.string().trim().min(8).optional()` | `String?` | Não | Número com DDI e DDD (ex: `"5511999998888"`). Se omitido, utiliza o `wa_id` do usuário logado. |
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Código enviado para o seu WhatsApp",
      "expiresIn": 300,
      "retryAfter": 60
    }
    ```
  - `400 Bad Request`:
    ```json
    {
      "success": false,
      "message": "Número de WhatsApp não informado."
    }
    ```
  - `403 Forbidden` (Número em uso por outra conta):
    ```json
    {
      "success": false,
      "code": "PHONE_ALREADY_VERIFIED_OTHER_ACCOUNT",
      "message": "Este número de WhatsApp já está verificado em outra conta."
    }
    ```
  - `403 Forbidden` (Rate Limit):
    ```json
    {
      "success": false,
      "retryAfter": 45,
      "message": "Por favor, aguarde 45 segundos antes de solicitar um novo código."
    }
    ```

#### `POST /profile/phone/code/verify`

- **Descrição e Regra de Negócio:** Valida o código OTP de 6 dígitos e confirma o WhatsApp da conta do usuário autenticado.
  1. **Validação do Código:** Compara o código informado com o token armazenado no Redis. Rejeita códigos inválidos ou expirados com erro `400 Bad Request`.
  2. **Anti-Reciclagem:** Revalida se o número não foi verificado por outra conta entre o envio e a validação.
  3. **Atualização no Banco de Dados:** Atualiza o usuário com `isNumberVerified: true` (e sincroniza `wa_id` caso tenha sido alterado) de forma atômica no MongoDB.
  4. **Invalidação de Cache Automática:** Remove imediatamente as chaves de cache de perfil no Redis (`profile:<userId>` e `profile:username:<userName>`).
- **Request Body:**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `code` | `z.string().length(6)` | `String` | Sim | Código numérico de 6 dígitos recebido no WhatsApp. |
  | `wa_id` | `z.string().trim().min(8).optional()` | `String?` | Não | Número associado (se omitido, usa o do usuário logado). |
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Número de WhatsApp verificado com sucesso!"
    }
    ```
  - `400 Bad Request`:
    ```json
    {
      "success": false,
      "message": "Código de verificação inválido ou expirado. Solicite um novo código."
    }
    ```

---

### 3.9 Upload de Mídia (`/upload`)

_(Requer Header `Authorization`)_

#### `GET /upload/presigned-url` (Presigned URL Direct Upload)

- **Descrição:** Gera uma URL pré-assinada temporária (Cloudflare R2 via AWS S3 SDK) autorizada para que o aplicativo cliente (Flutter) envie o arquivo binário diretamente via requisição HTTP `PUT`, sem intermediar binários na API Senpai (economizando 100% de CPU/banda no servidor principal). O processamento subsequente (conversão em WebP 512x512 ou 96x96 com Sharp) ocorre em segundo plano via worker assíncrono.
- **Query Params:**
  - `folder`: `"sticker"` (default), `"banner"`, `"avatar"`.
- **Validação de Cota & Verificação:** Possui os preHandlers `app.checkStorageQuota`, `app.requireVerifiedEmail` e `app.requireVerifiedNumber`. Se o usuário já tiver atingido a capacidade máxima de armazenamento de sua conta ou se não tiver confirmado e-mail/WhatsApp, a requisição é barrada com HTTP `403 Forbidden`.
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "uploadUrl": "https://<account-id>.r2.cloudflarestorage.com/<bucket>/sticker/<userName>/<filename>?...",
      "key": "sticker/<userName>/<filename>",
      "publicUrl": "https://<account-id>.r2.cloudflarestorage.com/<bucket>/sticker/<userName>/<filename>",
      "expiresIn": 300,
      "upload_url": "https://<account-id>.r2.cloudflarestorage.com/...",
      "public_id": "sticker/<userName>/<filename>",
      "data": {
        "uploadUrl": "https://<account-id>.r2.cloudflarestorage.com/...",
        "key": "sticker/<userName>/<filename>",
        "publicUrl": "https://<account-id>.r2.cloudflarestorage.com/...",
        "expiresIn": 300
      }
    }
    ```
- **Como utilizar no Flutter/Client:**
  O app envia um `PUT` direto para a `uploadUrl` com o binário no body:
  - Header: `Content-Type: image/webp` (ou o MIME correspondente).
  - Body: Bytes crus da imagem (`Uint8List`).

#### `POST /upload/` (Descontinuado / Upgrade Obrigatório)

- **Descrição:** Endpoint legado de upload multipart direto pelo servidor. Com a migração para o envio direto via Presigned URL (`GET /upload/presigned-url`), esta rota foi **descontinuada**. Requisições enviadas por versões legadas do aplicativo receberão uma resposta de erro instruindo o usuário a atualizar o app na Google Play Store ou App Store.
- **Respostas:**
  - `426 Upgrade Required`:
    ```json
    {
      "success": false,
      "code": "APP_UPDATE_REQUIRED",
      "message": "O envio direto de arquivos foi descontinuado. Por favor, atualize o aplicativo na Google Play Store ou App Store para continuar enviando suas figurinhas e fotos.",
      "upgrade_required": true
    }
    ```

#### `DELETE /upload/?key=...` ou `?public_id=...`

- **Descrição:** Exclui um arquivo do Cloudflare R2. Valida com rigor se a `key` contém o `userName` do usuário autenticado (`UploadHelper.verifyOwnership`) para prevenir deleção de arquivos de outros usuários. Suporta tanto o parâmetro `key` quanto `public_id` (retrocompatibilidade). Retorna erro amigável formatado por `errorPlugin` via `AppError`.

---

### 3.10 Conteúdos & Campanhas In-App (`/content`)

#### `GET /content/`

- **Descrição:** Consulta banners, comunicados e notificações ativas da plataforma (`start_at <= agora <= end_at`).
- **Query Params:**
  - `type`: `"banner" | "notification" | "announcement"`
  - `platform`: `"ios" | "android" | "both" | "all"`
- **Respostas:**
  - `200 OK`: `{"success": true, "contents": [ ...Content ]}`

---

### 3.11 Módulo Administrativo (`/admin/*`)

_(Requer Header `Authorization` de usuário com cargo `admin` ou `moderator`)_

- `GET /admin/users`: Listagem paginada de todos os usuários cadastrados.
- `GET /admin/users/:id`: Detalhes completos de um usuário por ID.
- `PATCH /admin/users/:id/status`: Altera status do usuário (`active`, `inactive` ou `restricted`). Ao reativar uma conta (`active`) que havia atingido o limite de strikes, o contador de strikes é zerado. Caso a conta passe a `restricted`, enfileira notificação formal de restrição por e-mail (`ACCOUNT_RESTRICTED`) ao usuário se possuir e-mail verificado.
- `PATCH /admin/users/:id/role`: Altera cargo do usuário (exclusivo de `admin`).
- `POST /admin/users/:id/petals/adjust`: Ajuste manual de saldo de pétalas com justificativa de auditoria (exclusivo de `admin`).
- `GET /admin/contents/`: Listagem administrativa de campanhas e comunicados.
- `POST /admin/contents/`: Criação de novo banner/notificação in-app.
- `GET /admin/contents/:id`: Detalhes de um comunicado.
- `PUT /admin/contents/:id`: Atualização de datas, links e imagens de comunicado.
- `DELETE /admin/contents/:id`: Remoção de comunicado (exclusivo de `admin`).
- `GET /admin/packs`: Listagem paginada de pacotes para moderação em ordem cronológica (retorna por padrão packs pendentes, banidos e restritos). Suporta filtro por `status` (`pending`, `banned`, `restricted`) e busca textual. Exclusivo para `developer`, `owner`, `moderator`, `admin`.
- `GET /admin/packs/:id`: Detalhes completos do pacote com a lista de denúncias recebidas (`pack` e `reports`). Exclusivo para `developer`, `owner`, `moderator`, `admin`.
- `PATCH /admin/packs/:id/moderation`: Execução atômica de uma das **5 ações de moderação de pacotes**:
  - **Payload (`moderatePackDtoSchema`):** `{ action: "APPROVE" | "RESTRICT" | "BAN" | "DELETE_WITH_STRIKE" | "DELETE_NO_STRIKE", status?: "approved" | "banned", reason?: string, reset_reports?: boolean, notes?: string }` (campo `action` obrigatório; suporta retrocompatibilidade normalizando automaticamente caso seja enviado apenas `status`).
  - **Ações Disponíveis:**
    1. `APPROVE`: Libera o pacote publicamente (`is_public: true`, `status: "approved"`), zera `reports_count` e dispara e-mail de liberação (`RELEASED`). Permitido para `admin` e `moderator`. Não pode ser aplicado a pacotes com status final `restricted`.
    2. `RESTRICT`: Restringe a visibilidade para estritamente privada (`is_public: false`, `status: "restricted"`), sem aplicar strike. O dono pode continuar usando e exportando para WhatsApp, mas não pode republicar. Dispara e-mail educativo `PACK_RESTRICTED`. Permitido para `admin` e `moderator`.
    3. `BAN`: Remove o pacote da comunidade (`is_public: false`, `status: "banned"`) e aplica 1 strike ao criador (caso não estivesse banido). Dispara e-mail `BANNED` (ou `BANNED_AND_RESTRICTED`). Permitido para `admin` e `moderator`.
    4. `DELETE_WITH_STRIKE`: Exclui definitivamente o pacote, apaga figurinhas, remove mídias no Cloudinary, recalcula armazenamento do dono e aplica 1 strike (respeitando o teto de 1 strike por pacote caso já estivesse banido). Dispara e-mail `PACK_DELETED_WITH_STRIKE`. **Exclusivo para `admin`** (retorna `403 Forbidden` `MODERATION_ACTION_FORBIDDEN` se chamado por `moderator`).
    5. `DELETE_NO_STRIKE`: Exclusão definitiva de mídias e conteúdo sem penalidade e sem disparo de e-mail ao criador. **Exclusivo para `admin`** (retorna `403 Forbidden` se chamado por `moderator`).
  - **Atomicidade & Concorrência:** As atualizações e deleções no MongoDB validam o status anterior esperado. Caso o pacote já tenha sido moderado simultaneamente, retorna `409 Conflict` (`PACK_MODERATION_CONFLICT`).
  - **Auditoria Permanente:** Cada ação executada registra snapshot na coleção `pack_moderation_logs` com o ID e username do moderador, motivo, notas, arquivos expurgados e strikes resultantes.
- `GET /admin/groups`: Listagem paginada de itens de grupos para moderação (desenrolados via aggregation `$unwind`). Suporta filtro objetivo por `status` (`pending`, `accepted`, `rejected` — padrão `pending`), ordenação temporal `order` (`desc` para mais recentes, `asc` para mais antigos — padrão `desc`), e paginação (`page`, `limit`). Exclusivo para `admin`, `moderator`. Retorna `{ success: true, items: [...], total, page, limit, totalPages }`, onde cada item possui `groupId`, `userId`, `username`, `userEmail`, `userRole`, `itemId`, `title`, `url`, `status`, `requestType` (`created`, `updated`, `deleted`), `requested_at`, `decided_at`, `decided_by_username` e `moderation_note`.
- `PATCH /admin/groups/:groupId/items/:itemId/moderation`: Aprovação ou rejeição atômica de item de grupo pendente (`action: "accepted" | "rejected"`, `note?: string` opcional de até 180 caracteres). Exclusivo para `admin`, `moderator`.
  - **Atomicidade & Concorrência:** A atualização no MongoDB é condicional ao predicado `groups.status: "pending"`. Caso o item já tenha sido decidido por outro moderador concorrente, retorna imediatamente `409 Conflict` (`"Este item de grupo já foi moderado anteriormente."`).
  - **Auditoria:** Grava no subdocumento do item o status final, timestamp de decisão (`decided_at`), ID e username do moderador (`decided_by`, `decided_by_username`) e a justificativa opcional (`moderation_note`).
  - **Notificação ao Proprietário:** Caso o usuário criador do grupo possua e-mail verificado (`isEmailVerified: true`), dispara e-mail transacional estilizado (`group-moderation-outcome-email-template`) comunicando a decisão (aprovação ou rejeição com o motivo informado pelo moderador).

---

### 3.12 Missões Diárias, Níveis & Atividade (`/missions`)

_(Requer Header `Authorization`)_

O módulo de gamificação do Senpai estimula a retenção e o engajamento diário dos usuários através de missões com objetivos práticos, acúmulo de experiência (**XP**), progressão de **Nível (1 ao 100)**, ofensivas (**Streaks**) e bonificação em **Pétalas**.

#### Regras de Negócio e Mecânicas de Gamificação:

1. **Ciclo Diário Sincronizado:** O ciclo diário de missões é rigorosamente alinhado ao fuso de Brasília (`QuotaHelper.getCycleInfo()`), com virada todos os dias às **06:00 BRT** (09:00 UTC), gerando a chave de ciclo `YYYY-MM-DD` (ex: `"2026-09-18"`).
2. **Ciclo Semanal ISO & Dias Ativos:** Acompanha os dias em que o usuário esteve ativo na semana corrente (`DateUtils.getIsoWeekIdentifier`, ex: `"2026-W38"`). Ao virar a semana ISO, o array `weekly_active_days` é reiniciado com o novo dia.
3. **Ofensiva Diária (Streak):**
   - Se o usuário acessar o app no mesmo ciclo diário: o streak é mantido.
   - Se o último ciclo ativo foi o dia anterior (`yesterday`): o streak é incrementado em `+1`.
   - Se houver quebra de 1 ou mais dias: a ofensiva é resetada para `1`.
4. **Sistema Progressivo de Níveis & XP (`LevelHelper`):**
   - **Nível Máximo:** `100`.
   - **Fórmula de XP Necessário:** `xpForLevel(level) = 1000 + (level - 1) * 80`.
     - _Nível 1:_ 1.000 XP
     - _Nível 2:_ 1.080 XP
     - _Nível 3:_ 1.160 XP ...
   - O cálculo decompõe o `total_xp` acumulado, calculando o nível atual, o progresso percentual (`progress` de `0.0` a `1.0`), o XP no nível (`xpInLevel`) e o XP faltante para o próximo nível (`xpNeeded`).
5. **Missões Estáticas Diárias (Rotação Determinística por `cycle_date`):**
   - O catálogo `STATIC_MISSIONS` possui 30 missões divididas em 3 métricas (`app_checkin`, `stickers_created`, `packs_favorited`). A cada ciclo diário (`cycle_date`, virada às 06:00 BRT), `MissionService.getMissions(cycleDate)` seleciona deterministicamente **3 missões do dia** (1 por métrica):
   - Métrica `app_checkin` (ex.: `daily_checkin` — "Presença Diária"): Abrir o app no dia. Concluída automaticamente ao consultar o overview diário.
   - Métrica `stickers_created` (ex.: `create_sticker` — "Criar Figurinha"): Criar figurinhas no editor no ciclo atual.
   - Métrica `packs_favorited` (ex.: `favorite_pack` — "Apoiar a Comunidade"): Adicionar pacotes públicos aos favoritos no ciclo atual.
   - `vip_daily_reward` ("Presente diário VIP"): benefício diário exclusivo de assinatura ativa. Para `subscription.type = "PRO"`, recompensa `+20 Pétalas`; para `subscription.type = "MESTRE"`, recompensa `+40 Pétalas`; não concede XP. A missão nasce `completed: true` e `claimed: false` assim que a assinatura VIP estiver ativa no ciclo atual, inclusive quando a ativação ocorrer depois das 06:00 BRT. Usuários `FREE` não recebem esta missão no overview. Em 30 resgates diários consecutivos, o total nominal é de `600 Pétalas` no PRO e `1.200 Pétalas` no MESTRE.
   - `daily_checkin` e `vip_daily_reward` são recompensas independentes. Resgatar a presença diária não marca, consome nem bloqueia o presente VIP, e o inverso também é verdadeiro; cada missão possui seu próprio `claimed` no ciclo.
6. **Resgate Atômico de Recompensas (`claim`):**
   - O resgate é transacionado atomicamente no MongoDB com `findOneAndUpdate` e predicado `$ne: missionId`.
   - Não permite resgate duplo no mesmo ciclo diário.
   - As recompensas em pétalas e XP são creditadas instantaneamente no documento do usuário.
   - Para `vip_daily_reward`, o backend revalida `premium` e `subscription.type` no momento do overview e do claim e calcula a recompensa no servidor (`PRO = 20`, `MESTRE = 40`). O cliente nunca envia quantidade de pétalas no payload e nunca credita o saldo localmente.
   - A revalidação de `vip_daily_reward` deve consultar o documento atual do usuário no MongoDB pelo `request.user._id`, em vez de depender somente do snapshot de assinatura gravado em um JWT emitido antes de um webhook do RevenueCat. O JWT continua identificando/autorizando a conta, enquanto o estado persistido atual decide a elegibilidade e o tier da recompensa.
   - Se uma assinatura PRO/MESTRE for ativada durante o ciclo atual, `vip_daily_reward` fica imediatamente elegível naquele mesmo ciclo, desde que ainda não tenha sido resgatada. A próxima elegibilidade nasce somente na virada das 06:00 BRT.

---

#### `GET /missions/daily`

- **Descrição:** Retorna o panorama completo de missões do dia, progresso do usuário, nível, XP, streak e histórico semanal de presença. Ao chamar este endpoint, a presença diária (`daily_checkin`) é automaticamente completada e a atividade é atualizada.
- **Headers:** `Authorization: Bearer <token>`
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "cycle_date": "2026-09-18",
      "level_info": {
        "level": 3,
        "xpInLevel": 420,
        "xpNeeded": 1160,
        "progress": 0.3621
      },
      "activity": {
        "current_streak": 5,
        "weekly_active_days": [
          "2026-09-15",
          "2026-09-16",
          "2026-09-17",
          "2026-09-18"
        ],
        "week_cycle": "2026-W38"
      },
      "missions": [
        {
          "id": "daily_checkin",
          "title": "Presença Diária",
          "description": "Abra o Senpai e confira suas novidades do dia.",
          "goal": 1,
          "metric": "app_checkin",
          "reward": {
            "xp": 40,
            "petals": 5
          },
          "active": true,
          "current_progress": 1,
          "completed": true,
          "claimed": false
        },
        {
          "id": "create_sticker",
          "title": "Criar Figurinha",
          "description": "Crie pelo menos 1 figurinha no editor hoje.",
          "goal": 1,
          "metric": "stickers_created",
          "reward": {
            "xp": 120,
            "petals": 20
          },
          "active": true,
          "current_progress": 1,
          "completed": true,
          "claimed": false
        },
        {
          "id": "favorite_pack",
          "title": "Apoiar a Comunidade",
          "description": "Adicione 1 pacote público aos seus favoritos.",
          "goal": 1,
          "metric": "packs_favorited",
          "reward": {
            "xp": 80,
            "petals": 10
          },
          "active": true,
          "current_progress": 0,
          "completed": false,
          "claimed": false
        },
        {
          "id": "vip_daily_reward",
          "title": "Presente diário VIP",
          "description": "Seu presente diário da Senpai está pronto para resgate.",
          "goal": 1,
          "metric": "vip_daily_reward",
          "reward": {
            "xp": 0,
            "petals": 40
          },
          "active": true,
          "current_progress": 1,
          "completed": true,
          "claimed": false
        }
      ]
    }
    ```

---

#### `POST /missions/:id/claim`

- **Descrição:** Reivindica as recompensas (XP e Pétalas) de uma missão diária concluída.
- **Headers:** `Authorization: Bearer <token>`
- **URL Params:**
  - `id`: Identificador da missão (ex: `"daily_checkin"`, `"create_sticker"`, `"favorite_pack"`, `"vip_daily_reward"`).
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Recompensa resgatada com sucesso!",
      "petals_balance": 125,
      "total_xp": 2660,
      "level_info": {
        "level": 3,
        "xpInLevel": 500,
        "xpNeeded": 1160,
        "progress": 0.431
      }
    }
    ```
  - `500 Internal / Regra de Negócio` (Missão incompleta ou já resgatada):
    ```json
    {
      "message": "Missão ainda não foi concluída."
    }
    ```
    ou
    ```json
    {
      "message": "Recompensa já foi resgatada ou ciclo expirou."
    }
    ```

---

#### `POST /missions/achievements/:id/claim`

- **Descrição:** Resgata e persiste de forma atômica uma conquista única (`STATIC_ACHIEVEMENTS`) no array `achievements` (`{ id, title }`) do perfil do usuário e credita as pétalas correspondentes em `petals_balance`. Invalida o cache `profile:${userId}` no Redis.
- **Headers:** `Authorization: Bearer <token>`
- **URL Params:**
  - `id`: Identificador estável da conquista no catálogo (`welcome`, `first_sticker`, `explorer`, `collector`, `sticker_fan`, `sticker_master`, `creator`, `artist`, `master_creator`, `first_pack`, `pack_collector`, `returning`, `one_week`, `one_month`, `vip`, `vip_master`, `whatsapp_pack`, `pack_curator`, `social_butterfly`).
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Conquista resgatada com sucesso!",
      "achievement": {
        "id": "welcome",
        "title": "Bem-vindo à Senpai"
      },
      "reward_petals": 10,
      "petals_balance": 135
    }
    ```
  - `404 Not Found` (`ACHIEVEMENT_NOT_FOUND`): Conquista inexistente no catálogo.
  - `409 Conflict` (`ACHIEVEMENT_ALREADY_CLAIMED`): Conquista já resgatada anteriormente pela conta.

---

#### `POST /missions/achievements/sync`

- **Descrição:** Reconcilia silenciosamente conquistas únicas já resgatadas localmente pelo dispositivo com o array `achievements` do usuário no MongoDB, sem creditar pétalas duplicadas. Invalida o cache `profile:${userId}` no Redis.
- **Headers:** `Authorization: Bearer <token>`
- **Request Body:**
  ```json
  {
    "achievement_ids": ["welcome", "creator"]
  }
  ```
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "achievements": [
        { "id": "welcome", "title": "Bem-vindo à Senpai" },
        { "id": "creator", "title": "Criador" }
      ]
    }
    ```

---

### 3.13 Faturamento & Webhooks RevenueCat (`/webhooks/revenuecat`)

Módulo responsável pelo processamento de eventos de compras in-app e assinaturas de planos VIP (VIP Pro e VIP Mestre) através da integração com **RevenueCat**.

#### `POST /webhooks/revenuecat`

- **Descrição & Regras de Negócio:**
  1. **Autenticação por Secret:** Requer header `Authorization: Bearer <REVENUECAT_WEBHOOK_SECRET>`. Requisições com token inválido ou ausente são rejeitadas com HTTP `401 Unauthorized`.
  2. **Identificação do Usuário:** O RevenueCat envia o campo `event.app_user_id`, que deve corresponder ao `_id` do usuário no MongoDB (Hex de 24 caracteres).
  3. **Tratamento de Eventos:**
     - `INITIAL_PURCHASE` / `RENEWAL`: Ativa o status `premium: true` no usuário e popula o objeto `subscription` com:
       - `start`: Data atual.
       - `end`: Data de expiração (`event.expiration_at_ms`).
       - `plan`: `"VIP_MESTRE"` (se `event.product_id === "vip_mestre"`) ou `"VIP_PRO"`.
       - `type`: `"MESTRE"` (se `event.product_id === "vip_mestre"`) ou `"PRO"`.
     - `CANCELLATION` / `EXPIRATION`: Atualiza `premium: false` e redefine `subscription: { type: "FREE" }` no perfil do usuário.
- **Request Body (RevenueCat Webhook Payload):**
  ```json
  {
    "event": {
      "type": "INITIAL_PURCHASE",
      "app_user_id": "66dec987a123b456c7890123",
      "product_id": "vip_mestre",
      "expiration_at_ms": 1735689600000
    }
  }
  ```
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true
    }
    ```
  - `401 Unauthorized`:
    ```json
    {
      "error": "Unauthorized"
    }
    ```

---

### 3.14 Grupos do Usuário (`/group`)

Módulo responsável pela gestão de grupos e canais privados vinculados ao perfil do usuário autenticado (como links de grupos do WhatsApp ou comunidades). Cada usuário possui no máximo **1** registro de grupos associado à sua conta, contendo até 2 links.

O módulo é composto exclusivamente por rotas protegidas por JWT (`onRequest: app.authenticate`) para as operações de CRUD do usuário autenticado. A decisão de aprovação ou rejeição de itens de grupos é realizada no painel administrativo do aplicativo (`/admin/groups`) por usuários com cargo `admin` ou `moderator`. O e-mail de notificação disparado ao moderador possui caráter estritamente informativo (sem links de ação direta e sem a URL externa).

#### `GET /group/`

- **Descrição:** Retorna o registro de grupos do usuário autenticado.
- **Headers:** `Authorization: Bearer <token>` (Obrigatório).
- **Respostas:**
  - `200 OK` (Com grupos cadastrados):
    ```json
    {
      "success": true,
      "groups": {
        "_id": "67f1a2b3c4d5e6f7a8b9c0d1",
        "user_id": "66dec987a123b456c7890123",
        "groups": [
          {
            "id": "e4b10b88-197e-4869-a1b7-99b50db15d42",
            "title": "Comunidade Oficial",
            "url": "https://chat.whatsapp.com/Exemplo1",
            "status": "accepted"
          },
          {
            "id": "18f97e29-cb62-4217-a0bf-40ca95be8570",
            "title": "Grupo VIP",
            "url": "https://chat.whatsapp.com/Exemplo2",
            "status": "pending"
          }
        ],
        "created_at": "2026-09-26T18:00:00.000Z",
        "updated_at": "2026-09-26T18:00:00.000Z"
      }
    }
    ```
  - `400 Bad Request` (Sem grupos cadastrados):
    ```json
    {
      "success": false,
      "message": "Parece que você ainda não cadastrou nenhum grupo"
    }
    ```
  - `401 Unauthorized`: Sessão expirada ou token ausente.

#### `GET /group/:id`

- **Descrição:** Busca um registro de grupos pelo seu `_id`.
- **Headers:** `Authorization: Bearer <token>` (Obrigatório).
- **Parâmetros de Rota:**
  | Parâmetro | Tipo | Descrição |
  | :--- | :--- | :--- |
  | `id` | `String` (ObjectId hex de 24 caracteres) | Identificador único do registro de grupo. |
- **Regra de Propriedade (Ownership):** O grupo deve obrigatoriamente pertencer ao usuário autenticado (`PermissionHelper.verifyOwnership`). Caso pertença a outro usuário, retorna `403 Forbidden`.
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "group": {
        "_id": "67f1a2b3c4d5e6f7a8b9c0d1",
        "user_id": "66dec987a123b456c7890123",
        "groups": [
          {
            "id": "e4b10b88-197e-4869-a1b7-99b50db15d42",
            "title": "Comunidade Oficial",
            "url": "https://chat.whatsapp.com/Exemplo1",
            "status": "accepted"
          }
        ],
        "created_at": "2026-09-26T18:00:00.000Z",
        "updated_at": "2026-09-26T18:00:00.000Z"
      }
    }
    ```
  - `403 Forbidden`: `{"success": false, "message": "Operação não permitida: você não é o proprietário deste grupo"}`
  - `404 Not Found`: `{"success": false, "message": "Grupo não encontrado"}`

#### `POST /group/`

- **Descrição:** Cria o registro de grupos para o usuário autenticado ou adiciona novo item ao documento existente.
- **Headers:** `Authorization: Bearer <token>` (Obrigatório).
- **Regras de Negócio:**
  1. **Criação ou Adição Automática (Upsert Lógico):** Cada usuário possui no máximo 1 documento de grupos. Se o usuário ainda não possuir grupos cadastrados, o documento é criado. Caso o usuário já possua 1 grupo cadastrado e envie mais 1 grupo via `POST /group/`, o novo item é adicionado ao documento existente.
  2. **Limite Máximo de 2 Grupos:** A soma total de grupos vinculados à conta não pode exceder 2 itens. Se o usuário já tiver 2 grupos cadastrados (ou tentar enviar uma quantidade que exceda o limite), a requisição é rejeitada com `400 Bad Request`.
  3. **Identificador Automático:** Se o campo `id` não for informado no payload de cada item, um identificador UUID único é gerado automaticamente pelo servidor (`crypto.randomUUID()`).
  4. **Status Padrão e Ciclo de Moderação:** Todo novo grupo ou item cadastrado recebe automaticamente o status `"pending"`.
  5. **Disparo do E-mail de Notificação de Moderação:** Um e-mail transacional informativo é disparado para `MODERATOR_EMAIL` com os dados do solicitante, nome do grupo, tipo de solicitação (`created`) e data/hora, orientando o moderador a acessar a tela de moderação no aplicativo Senpai. O e-mail não contém links externos nem botões de aprovação/rejeição.
- **Request Body (`createGroupDtoSchema`):**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `groups` | `z.array(groupItemSchema).min(1).max(2)` | `List<GroupItem>` | Sim | Array contendo de 1 a 2 grupos. |
  | `groups[].id` | `z.string().default(uuid)` | `String?` | Não | Identificador único do item (UUID gerado automaticamente se omitido). |
  | `groups[].title` | `z.string().min(1)` | `String` | Sim | Título/nome do grupo. |
  | `groups[].url` | `z.url()` | `String` | Sim | Link de acesso ou convite (deve ser uma URL válida). |
  | `groups[].status` | `z.enum(["pending", "accepted", "rejected"]).default("pending")` | `String?` | Não | Status de moderação (atribuído como `"pending"` por padrão). |
- **Payload de Exemplo:**
  ```json
  {
    "groups": [
      {
        "title": "Comunidade de Membros",
        "url": "https://chat.whatsapp.com/ABC123xyz"
      },
      {
        "title": "Canal de Avisos",
        "url": "https://chat.whatsapp.com/DEF456uvw"
      }
    ]
  }
  ```
- **Respostas:**
  - `201 Created`:
    ```json
    {
      "success": true,
      "message": "Grupo criado com sucesso",
      "group": {
        "_id": "67f1a2b3c4d5e6f7a8b9c0d1",
        "user_id": "66dec987a123b456c7890123",
        "groups": [
          {
            "id": "e4b10b88-197e-4869-a1b7-99b50db15d42",
            "title": "Comunidade de Membros",
            "url": "https://chat.whatsapp.com/ABC123xyz",
            "status": "pending"
          },
          {
            "id": "18f97e29-cb62-4217-a0bf-40ca95be8570",
            "title": "Canal de Avisos",
            "url": "https://chat.whatsapp.com/DEF456uvw",
            "status": "pending"
          }
        ],
        "created_at": "2026-09-26T18:00:00.000Z",
        "updated_at": "2026-09-26T18:00:00.000Z"
      }
    }
    ```
  - `400 Bad Request`: `{"success": false, "message": "Você já atingiu o limite de 2 grupos"}`

#### `PUT /group/:id`

- **Descrição:** Atualiza os dados ou links de grupos do registro do usuário autenticado por completo.
- **Headers:** `Authorization: Bearer <token>` (Obrigatório).
- **Parâmetros de Rota:** `id` (ObjectId do registro de grupo).
- **Regra de Propriedade (Ownership):** O grupo precisa pertencer ao usuário autenticado (`PermissionHelper.verifyOwnership`).
- **Request Body (`updateGroupDtoSchema`):**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `groups` | `z.array(groupItemSchema).min(1).max(2).optional()` | `List<GroupItem>?` | Não | Novo array de 1 a 2 grupos. |
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Grupo atualizado com sucesso",
      "group": {
        "_id": "67f1a2b3c4d5e6f7a8b9c0d1",
        "user_id": "66dec987a123b456c7890123",
        "groups": [
          {
            "id": "e4b10b88-197e-4869-a1b7-99b50db15d42",
            "title": "Comunidade Atualizada",
            "url": "https://chat.whatsapp.com/NovoLink",
            "status": "pending"
          }
        ],
        "created_at": "2026-09-26T18:00:00.000Z",
        "updated_at": "2026-09-26T18:30:00.000Z"
      }
    }
    ```
  - `403 Forbidden`: `{"success": false, "message": "Operação não permitida: você não é o proprietário deste grupo"}`
  - `404 Not Found`: `{"success": false, "message": "Grupo não encontrado"}`

#### `PATCH /group/item/:itemId`

- **Descrição:** Atualiza pontualmente um item específico dentro do array `groups` do usuário autenticado (atualiza apenas `title` e/ou `url`), preservando os outros itens do array sem sobrescrevê-los.
- **Headers:** `Authorization: Bearer <token>` (Obrigatório).
- **Parâmetros de Rota:**
  | Parâmetro | Tipo | Descrição |
  | :--- | :--- | :--- |
  | `itemId` | `String` (UUID do item) | Identificador único do item a ser atualizado. |
- **Regras de Negócio:**
  1. **Reset Automático para Pending:** Qualquer alteração no título ou na URL do item redefine atômica e compulsoriamente seu status para `"pending"` (`groups.$.status = "pending"`), garantindo que alterações em links já aprovados passem novamente pelo crivo da moderação.
  2. **Notificação de Moderação:** Um novo e-mail informativo é disparado para `MODERATOR_EMAIL` com os dados da atualização (`updated`), orientando a moderação dentro do aplicativo Senpai.
- **Request Body (`updateGroupItemDtoSchema`):**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `title` | `z.string().min(1).optional()` | `String?` | Não | Novo título do item. |
  | `url` | `z.url().optional()` | `String?` | Não | Nova URL do item. |
- **Payload de Exemplo:**
  ```json
  {
    "title": "Canal de Avisos Atualizado"
  }
  ```
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Grupo Canal de Avisos Atualizado atualizado com sucesso",
      "group": {
        "_id": "67f1a2b3c4d5e6f7a8b9c0d1",
        "user_id": "66dec987a123b456c7890123",
        "groups": [
          {
            "id": "e4b10b88-197e-4869-a1b7-99b50db15d42",
            "title": "Comunidade de Membros",
            "url": "https://chat.whatsapp.com/ABC123xyz",
            "status": "accepted"
          },
          {
            "id": "18f97e29-cb62-4217-a0bf-40ca95be8570",
            "title": "Canal de Avisos Atualizado",
            "url": "https://chat.whatsapp.com/DEF456uvw",
            "status": "pending"
          }
        ],
        "created_at": "2026-09-26T18:00:00.000Z",
        "updated_at": "2026-09-26T18:35:00.000Z"
      }
    }
    ```
  - `400 Bad Request`: `{"success": false, "message": "Item do grupo não encontrado"}` ou `"Nenhum dado informado para atualização"`
  - `401 Unauthorized`: Sessão expirada ou token ausente.

#### `DELETE /group/item/:itemId`

- **Descrição:** Remove um item de grupo específico pelo seu `itemId` dentro do array `groups` do usuário autenticado. Se for o único grupo restante do usuário, remove o item e exclui o documento limpo.
- **Headers:** `Authorization: Bearer <token>` (Obrigatório).
- **Parâmetros de Rota:**
  | Parâmetro | Tipo | Descrição |
  | :--- | :--- | :--- |
  | `itemId` | `String` (UUID do item) | Identificador único do item a ser removido. |
- **Regra de Auditoria:** Dispara um e-mail de notificação para o moderador informando a remoção do grupo com dados de auditoria do item excluído.
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Item do grupo removido com sucesso",
      "group": {
        "_id": "67f1a2b3c4d5e6f7a8b9c0d1",
        "user_id": "66dec987a123b456c7890123",
        "groups": [
          {
            "id": "e4b10b88-197e-4869-a1b7-99b50db15d42",
            "title": "Comunidade de Membros",
            "url": "https://chat.whatsapp.com/ABC123xyz",
            "status": "accepted"
          }
        ],
        "created_at": "2026-09-26T18:00:00.000Z",
        "updated_at": "2026-09-26T18:40:00.000Z"
      }
    }
    ```
  - `400 Bad Request`: `{"success": false, "message": "Item do grupo não encontrado"}`
  - `401 Unauthorized`: Sessão expirada ou token ausente.

#### `DELETE /group/:id`

- **Descrição:** Remove o registro de grupos do usuário autenticado.
- **Headers:** `Authorization: Bearer <token>` (Obrigatório).
- **Parâmetros de Rota:** `id` (ObjectId do registro de grupo).
- **Regra de Propriedade (Ownership):** O grupo precisa pertencer ao usuário autenticado.
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Grupo removido com sucesso"
    }
    ```
  - `403 Forbidden`: `{"success": false, "message": "Operação não permitida: você não é o proprietário deste grupo"}`
  - `404 Not Found`: `{"success": false, "message": "Grupo não encontrado"}`

---

### 3.15 Webhooks de E-mail Resend (`/webhooks/resend`)

Módulo responsável por receber e processar eventos transacionais de e-mail disparados pelo **Resend** (provedor oficial integrado via `ResendEmailProvider`). Permite rastreamento de entregas, cliques em links e controle de reputação de e-mails da aplicação.

#### `POST /webhooks/resend`

- **Descrição e Regra de Negócio:**
  1. **Validação Criptográfica de Assinatura Svix:** O webhook do Resend utiliza o padrão Svix para autenticidade. O endpoint extrai os cabeçalhos obrigatórios `svix-id`, `svix-timestamp` e `svix-signature` e valida a integridade do payload bruto (`request.rawBody`) via `app.mailer.verifyWebhook(...)` utilizando a chave secreta `RESEND_WEBHOOK_SECRET`.
  2. **Configuração de Raw Body:** A rota é configurada explicitamente com `{ config: { rawBody: true } }` através do plugin `fastify-raw-body`, garantindo que a assinatura seja conferida exatamente contra o payload original recebido sem transformações de serialização.
  3. **Eventos Monitorados:**
     - `email.clicked`: O destinatário clicou em um link contido no e-mail (ex: link de recuperação de senha ou moderação). O backend registra o evento para telemetria.
     - `email.complained`: O usuário marcou a mensagem como spam ou reportou abuso.
     - `email.delivered`, `email.bounced`, etc.: Eventos informativos adicionais de entrega.
- **Headers:**
  | Header | Tipo | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- |
  | `svix-id` | `String` | Sim | Identificador exclusivo da mensagem/evento Svix. |
  | `svix-timestamp` | `String` | Sim | Timestamp Unix em segundos da emissão do webhook. |
  | `svix-signature` | `String` | Sim | Assinatura HMAC criptográfica calculada pelo Svix. |
  | `Content-Type` | `String` | Sim | `application/json` |
- **Payload de Exemplo (Webhook do Resend):**
  ```json
  {
    "type": "email.clicked",
    "created_at": "2026-09-27T18:45:00.000Z",
    "data": {
      "email_id": "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794",
      "from": "Senpai Security <security@senpaiapp.com>",
      "to": ["user@example.com"],
      "subject": "Redefinição de Senha",
      "click": {
        "link": "https://senpaiapp.com/pt/reset-password?token=6f8a...",
        "timestamp": "2026-09-27T18:45:00.000Z"
      }
    }
  }
  ```
- **Respostas:**
  - `200 OK`:
    ```json
    {
      "success": true,
      "message": "Webhook processed"
    }
    ```
  - `400 Bad Request` (Headers Svix ausentes):
    ```json
    {
      "success": false,
      "message": "Missing svix headers"
    }
    ```
  - `400 Bad Request` (Falha na assinatura criptográfica):
    ```json
    {
      "success": false,
      "message": "Invalid webhook signature"
    }
    ```

---

### 3.16 Assistente de IA / Chat do Senpai (`/chat`)

Módulo de Inteligência Artificial conversacional oficial do **Bot do Senpai**, alimentado pelo Google Gemini via Vercel AI SDK (`@ai-sdk/google`). O assistente é **especializado exclusivamente no produto**, oferecendo suporte ao usuário sobre funcionalidades, criação de figurinhas (estáticas e dinâmicas/vídeos/GIFs), pacotes, limites de planos, personalização e economia de pétalas.

#### Diretrizes e Guardrails do Chatbot

1. **Escopo Estrito:** Perguntas fora do tema do Senpai (política, celebridades, receitas, código genérico, notícias) são redirecionadas educada e brevemente.
2. **Anti-Alucinação:** Não inventa informações não existentes na base oficial. Caso não encontre a resposta, informa com transparência e oferece suporte sobre os recursos e planos disponíveis.
3. **Conversão para Assinatura:** Detalha benefícios dos planos Free, VIP Pro e VIP Mestre e direciona para o site [https://botdosenpai.com.br](https://botdosenpai.com.br) ou compras no app.

#### `POST /chat/`

- **Descrição e Regra de Negócio:**
  1. **Autenticação Obrigatória:** O endpoint exige token JWT válido no header `Authorization: Bearer <jwt_token>`.
  2. **Entrada Flexível (Pergunta Única ou Histórico Multi-turn):** Aceita tanto uma pergunta simples em `prompt` quanto a lista de histórico em `messages`, permitindo chats contínuos e contextuais no Flutter.
  3. **Streaming HTTP em Tempo Real:** O endpoint **não** responde com um JSON estático. Ele responde com um fluxo contínuo de texto (`Transfer-Encoding: chunked` e `Content-Type: text/plain; charset=utf-8`). Cada chunk emitido pela conexão contém uma fatia do texto gerado pela IA, proporcionando o efeito de digitação em tempo real (typewriter) no app Flutter.
- **Headers da Requisição:**
  | Header | Tipo | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- |
  | `Authorization` | `String` | Sim | Token JWT no formato `Bearer <token>`. |
  | `Content-Type` | `String` | Sim | `application/json` |
- **Request Body (JSON):**
  | Campo | Tipo Zod | Tipo Dart | Obrigatório? | Descrição |
  | :--- | :--- | :--- | :--- | :--- |
  | `messages` | `z.array(chatMessageDtoSchema).min(1)` | `List<ChatMessageDto>` | Sim | Lista contendo ao menos uma mensagem (pergunta atual ou histórico completo). |

- **Estrutura de `ChatMessageDto` (cada item da lista `messages`):**
  | Campo | Tipo | Valores Permitidos | Descrição |
  | :--- | :--- | :--- | :--- |
  | `role` | `String` | `"user" \| "assistant" \| "system"` | Papel do emissor da mensagem. |
  | `content` | `String` | Texto não vazio (`min(1)`) | Conteúdo textual da mensagem enviada ou recebida. |

- **Exemplo de Request Body (Pergunta simples / 1 mensagem):**

  ```json
  {
    "messages": [
      {
        "role": "user",
        "content": "Como faço para criar uma figurinha animada?"
      }
    ]
  }
  ```

- **Exemplo de Request Body (Histórico de conversa / Multi-turn contínuo):**

  ```json
  {
    "messages": [
      {
        "role": "user",
        "content": "Quais são os planos disponíveis?"
      },
      {
        "role": "assistant",
        "content": "O Bot do Senpai oferece três planos: Free, VIP Pro e VIP Mestre..."
      },
      {
        "role": "user",
        "content": "Quanto de armazenamento tem o VIP Pro?"
      }
    ]
  }
  ```

- **Headers da Resposta de Sucesso (HTTP 200):**
  | Header | Valor | Descrição |
  | :--- | :--- | :--- |
  | `Content-Type` | `text/plain; charset=utf-8` | Formato textual codificado em UTF-8. |
  | `Transfer-Encoding` | `chunked` | Indica que os dados são enviados em fluxo (stream) em tempo real. |

- **Respostas:**
  - `200 OK` (Stream de texto puro contínuo):
    Os chunks chegam em sequência contínua à medida que o modelo Gemini os produz:
    ```text
    O Plano
     VIP Pro oferece
     3 GB de armazenamento
     em nuvem para suas figurinhas.
    ```
  - `400 Bad Request` (Validação Zod):
    ```json
    {
      "success": false,
      "message": "A lista de mensagens deve conter ao menos 1 mensagem"
    }
    ```
  - `401 Unauthorized` (Token ausente ou expirado):
    ```json
    {
      "success": false,
      "message": "Sua sessão expirou ou é inválida. Por favor, faça login novamente."
    }
    ```
  - `500 Internal Server Error` (Erro inesperado):
    ```json
    {
      "success": false,
      "message": "Erro interno do servidor"
    }
    ```

---

## 4. Modelos e Enums do Domínio

### Enums

```typescript
// Roles de Autorização do Usuário (RBAC)
export type UserRole = "user" | "admin" | "moderator";

// Tipo / Identidade da Conta (Persona)
export type UserAccountType =
  | "member"
  | "senpai"
  | "developer"
  | "owner"
  | "partner"
  | "company";

// Status da Conta
export type UserStatus = "active" | "inactive" | "restricted";

// Tipos de Assinatura VIP / Planos
export type VipType = "FREE" | "PRO" | "MESTRE";
export type VipPlan = "VIP_PRO" | "VIP_MESTRE";

// Tiers Canônicos de Armazenamento
export type PlanTier = "free" | "vip_pro" | "vip_master";

// Categorias de Pacotes
export type PackCategory =
  | "anime"
  | "memes"
  | "reactions"
  | "gaming"
  | "cute"
  | "utility"
  | "other";

// Ordenação de Pacotes
export type PackSortOption = "recent" | "popular" | "downloads" | "likes";
export type SortOrder = "asc" | "desc";

// Tipos de Figurinhas
export type StickerType = "dynamic" | "static";

// Tipos de Itens da Loja
export type StoreItemType =
  | "wallpaper"
  | "gift"
  | "badge"
  | "border"
  | "profile_frame"
  | "profile_picture"
  | "premium_subscription"
  | "other";

// Conteúdos e Plataformas
export type ContentType = "banner" | "notification" | "announcement";
export type ContentPlatform = "ios" | "android" | "both" | "all";

// Métricas de Missões Diárias
export type MissionMetric =
  | "app_checkin"
  | "stickers_created"
  | "packs_favorited"
  | "vip_daily_reward";

// Status de Moderação de Grupos
export type GroupItemStatus = "pending" | "accepted" | "rejected";
```

### Modelos de Gamificação & Missões

```typescript
export interface MissionReward {
  xp: number;
  petals: number;
}

export interface Mission {
  id: string;
  title: string;
  description: string;
  goal: number;
  metric: MissionMetric;
  reward: MissionReward;
  active: boolean;
}

export interface UserMissionProgressDto extends Mission {
  current_progress: number;
  completed: boolean;
  claimed: boolean;
}

export interface LevelInfo {
  level: number;
  xpInLevel: number;
  xpNeeded: number;
  progress: number; // 0.0 a 1.0 (percentual de progresso na barra)
}

export interface DailyMissionOverview {
  cycle_date: string;
  level_info: LevelInfo;
  activity: {
    current_streak: number;
    weekly_active_days: string[];
    week_cycle: string;
  };
  missions: UserMissionProgressDto[];
}

export interface ClaimMissionResult {
  petals_balance: number;
  total_xp: number;
  level_info: LevelInfo;
}
```

### Assinatura VIP do Usuário (`UserSubscription`)

```typescript
export interface UserSubscription {
  start?: Date | string;
  end?: Date | string;
  type: VipType;
  plan?: VipPlan;
}
```

### Perfil Público do Usuário (`PublicProfileDto`)

```typescript
export interface PublicProfileDto {
  name: string;
  userName: string;
  createdAt: Date | string;
  avatar_url?: string;
  banner_url?: string;
  bio?: string;
  isVerifiedCreator: boolean;
  role: UserRole;
  accountType: UserAccountType;
  followers_count: number;
  following_count: number;
}
```

### Snapshot de Cota (`QuotaSnapshotDto`)

```typescript
export interface QuotaSnapshotDto {
  cycleStart: string; // ISO 8601 UTC (início do ciclo diário atual)
  packName: string | null; // Nome do pacote ativo vinculado no dia
  createdStickerCount: number; // Figurinhas criadas hoje no ciclo (0 a 3 no Free)
  isUnlimited: boolean; // true para usuários VIP
}
```

### Modelo de Grupos e Moderação (`Group`, `GroupItem`)

```typescript
export interface GroupItem {
  id: string; // UUID gerado automaticamente
  title: string; // Título do grupo
  url: string; // URL de convite/acesso
  status: GroupItemStatus; // "pending" | "accepted" | "rejected"
}

export interface Group {
  _id: string; // ObjectId hex de 24 chars
  user_id: string; // ObjectId hex do usuário proprietário
  groups: GroupItem[]; // Lista de 1 a 2 grupos
  created_at: string | Date; // ISO 8601 UTC
  updated_at: string | Date; // ISO 8601 UTC
}

export interface GroupModerationTokenPayload {
  groupId: string;
  itemId: string;
  action: "accepted" | "rejected";
  moderatorEmail: string;
  createdAt: number; // Epoch timestamp em milissegundos
}
```

### DTOs do Chat de IA (`ChatMessageDto`, `ChatBodyDto`)

```typescript
export type ChatRole = "user" | "assistant" | "system";

export interface ChatMessageDto {
  role: ChatRole; // Papel da mensagem no chat
  content: string; // Conteúdo em texto puro
}

export interface ChatBodyDto {
  messages: ChatMessageDto[]; // Lista com ao menos 1 mensagem (histórico ou mensagem atual)
}
```

---

## 5. Guia de Melhores Práticas para o Flutter

1. **Tratamento de Código `QUOTA_EXCEEDED` (HTTP 403):**
   - Intercepte respostas HTTP 403 contendo `"code": "QUOTA_EXCEEDED"`.
   - Ao detectar este código, exiba diretamente um modal ou bottom-sheet de **Paywall / Assinatura VIP**, informando ao usuário que o limite gratuito do dia foi atingido e que assinantes VIP possuem criação sem restrições.
2. **Sincronização Econômica com `newBalance`:**
   - Na compra de itens da loja (`POST /store/:id/purchase`), utilize o valor retornado no campo `newBalance` para atualizar o estado local de pétalas do usuário (`petals_balance`) instantaneamente, evitando chamadas adicionais a `/profile`.
3. **Consumo Eficiente da Listagem de Pacotes:**
   - A listagem paginada (`GET /pack/`) fornece até 4 figurinhas em cada pacote para alimentar a visualização de carrossel/grid de preview. Não faça requisições adicionais para cada item da lista. Busque os detalhes completos (`GET /pack/:id`) apenas quando o usuário abrir a tela dedicada do pacote.
4. **Tratamento do Botão de Favorito:**
   - Ao tocar no botão de curtir/favoritar, envie `POST /pack/:id/favorite` e atualize o ícone e o contador baseado no boolean `isFavorite` retornado.
5. **Gestão do Ciclo Diário no App:**
   - Ao carregar a tela de criação de pacotes/figurinhas, consulte previamente `GET /creation/quota` para saber se o usuário Free já tem um pacote reservado no ciclo ou se ainda possui figurinhas disponíveis.
6. **Fluxo de Verificação de E-mail via OTP:**
   - Na tela de perfil ou configurações, use `POST /profile/email/code/send` e mapeie o campo `retryAfter` para acionar a contagem regressiva no botão de reenvio.
   - Após o sucesso em `POST /profile/email/code/verify`, a próxima requisição a `GET /profile/` refletirá `isEmailVerified: true` automaticamente devido à invalidação de cache pelo backend.
7. **Fluxo de Recuperação e Redefinição de Senha:**
   - **Disparo da Recuperação:** Na tela "Esqueci minha senha", faça um `POST /auth/password/recovery` passando `{ "email": "usuario@email.com" }`. O backend normaliza o e-mail (lowercase/trim), valida a vigência da conta e enfileira um e-mail com link de redefinição.
   - **Deep Link / Abertura Web:** O link recebido no e-mail aponta para `${PRODUCTION_URL}/pt/reset-password?token=<token>`. O aplicativo Flutter pode interceptar este domínio via App Links/Deep Links para abrir a tela de redefinição in-app capturando o query parameter `token`, ou permitir que o usuário realize o reset pelo navegador e retorne ao app para fazer o login.
   - **Submissão da Nova Senha:** Na tela de criação da nova senha, envie `POST /auth/reset-password` contendo `{ "token": "<token>", "password": "<novaSenha>" }` (mínimo de 8 caracteres). Com o retorno `200 OK`, direcione o usuário diretamente para a tela de login (`POST /auth/login/loginWithIdentifier`).
   - **Confirmação e Auditoria:** O backend dispara automaticamente um e-mail transacional de segurança informando a alteração da senha, com dados de auditoria (data e hora de Brasília, IP, localização aproximada e dispositivo).
8. **Integração do Módulo de Gamificação (Missões, Streaks e Níveis):**
   - **Inicialização da Tela de Recompensas:** Chame `GET /missions/daily` para carregar a lista de missões, a ofensiva atual (`current_streak`), os dias ativos da semana (`weekly_active_days`) e os dados de nível (`level_info`).
   - **Barra de Progresso de XP:** Utilize `level_info.progress` (valor de `0.0` a `1.0`) para preencher diretamente a barra de progresso linear no Flutter (`LinearProgressIndicator(value: levelInfo.progress)`), exibindo `${levelInfo.xpInLevel} / ${levelInfo.xpNeeded} XP`.
   - **Feedback Imediato de Resgate:** Ao tocar no botão "Resgatar" em uma missão concluída (`completed: true` e `claimed: false`), envie `POST /missions/:id/claim`. Atualize os estados locais do usuário com o retorno:
     - Substitua o saldo de pétalas por `result.petals_balance`.
     - Atualize o XP e o `level_info` do usuário.
     - Se `result.level_info.level > levelAnterior`, dispare uma animação festiva de **Level Up!** na UI.
     - Marque a missão localmente como `claimed: true`.
   - **Presente diário VIP:** Não crie saldo local nem uma rota paralela. Para PRO/MESTRE, procure a missão `vip_daily_reward` dentro do próprio `GET /missions/daily` e resgate-a com `POST /missions/vip_daily_reward/claim`. O valor exibido deve vir de `mission.reward.petals`; o saldo final deve vir exclusivamente de `result.petals_balance`. Após a confirmação de uma nova assinatura VIP, recarregue `GET /missions/daily` para que o benefício fique disponível imediatamente no ciclo atual.
9. **Integração de Assinaturas com RevenueCat:**
   - No cliente Flutter, configure o SDK do Purchases / RevenueCat informando o `_id` do MongoDB retornado no login (`request.user._id`) como `app_user_id`:
     `await Purchases.logIn(user.id);`
   - O backend processa o webhook oficial do RevenueCat (`POST /webhooks/revenuecat`) para conceder o status VIP (`premium: true`) e salvar o plano contratado (`VIP_PRO` ou `VIP_MESTRE`).
   - Após a conclusão da compra na App Store / Play Store pelo Flutter, recarregue os dados via `GET /profile/` para refletir imediatamente as novas cotas ilimitadas e o selo VIP no aplicativo.
10. **Tratamento de Cotas de Armazenamento no Flutter (`STORAGE_LIMIT_EXCEEDED`):**
    - Ao interceptar HTTP `403 Forbidden` com `code: "STORAGE_LIMIT_EXCEEDED"` no upload de mídias:
      - Leia o campo canônico `storage.plan_tier` (`"free" | "vip_pro" | "vip_master"`).
      - **Se `free`:** Apresente modal ou paywall oferecendo planos **VIP Pro (3 GB)** e **VIP Mestre (6 GB)**.
      - **Se `vip_pro`:** Apresente modal de upsell direcionado ao **VIP Mestre (6 GB)** destacando os 3 GB adicionais.
      - **Se `vip_master`:** Exiba alerta informando cota máxima e forneça atalho para a biblioteca de pacotes/figurinhas para liberar espaço.
    - O token JWT decodificado no login ou refresh (`request.user.subscription.type`) permite alternar a interface e exibir o selo de plano instantaneamente sem requisições adicionais de rede.
11. **Gestão e Exibição de Status de Grupos (`status: "pending" | "accepted" | "rejected"`):**
    - Na listagem ou tela de edição de grupos do perfil, utilize o campo `status` retornado em cada item para renderizar o estado de moderação:
      - `"pending"`: Exiba etiqueta ou badge âmbar de **"Em análise"**. O link não deve ser exibido publicamente para terceiros ou no feed público até que seja validado pela moderação.
      - `"accepted"`: Exiba badge verde **"Aprovado"** e torne o link clicável para comunidades ou membros.
      - `"rejected"`: Exiba badge vermelho **"Rejeitado"** e ofereça botão de edição imediato para que o usuário corrija o título ou o link.
    - Qualquer chamada a `PATCH /group/item/:itemId` atualizando título ou URL altera atômica e automaticamente o status para `"pending"` no backend, disparando um novo fluxo de moderação.
12. **Integração do Chat de IA com Streaming HTTP em Tempo Real no Flutter (Dart):**
    - **CRÍTICO - Não use `http.post` com `await`:** O método `http.post(...)` padrão do pacote `http` espera toda a resposta ser concluída antes de retornar a string inteira, o que destrói a experiência de streaming em tempo real.
    - **Como consumir corretamente:** Utilize `http.Request` + `client.send(request)` + `response.stream.transform(utf8.decoder)`. Dessa forma, cada pequeno pedaço (chunk) emitido pelo Gemini no backend chega imediatamente ao Flutter, permitindo renderizar o texto sendo digitado na tela instantaneamente.
    - **Exemplo completo de Service no Flutter (`ChatService.dart`):**

      ```dart
      import 'dart:async';
      import 'dart:convert';
      import 'package:http/http.dart' as http;

      class ChatMessage {
        final String role; // "user" | "assistant" | "system"
        String content;

        ChatMessage({required this.role, required this.content});

        Map<String, dynamic> toJson() => {
          'role': role,
          'content': content,
        };
      }

      class ChatService {
        final String baseUrl;
        http.Client? _client;

        ChatService({required this.baseUrl});

        /// Envia histórico completo de mensagens com streaming em tempo real
        Stream<String> streamChat({
          required List<ChatMessage> messages,
          required String token,
        }) async* {
          _client = http.Client();

          final request = http.Request('POST', Uri.parse('$baseUrl/chat/'));
          request.headers.addAll({
            'Content-Type': 'application/json',
            'Authorization': 'Bearer $token',
          });

          request.body = jsonEncode({
            'messages': messages.map((m) => m.toJson()).toList(),
          });

          final response = await _client!.send(request);

          if (response.statusCode != 200) {
            final errorBody = await response.stream.bytesToString();
            throw Exception('Falha no chat (${response.statusCode}): $errorBody');
          }

          // Transforma o fluxo binário em strings UTF-8 conforme os chunks chegam
          yield* response.stream.transform(utf8.decoder);
        }

        /// Cancela a requisição em andamento caso o usuário saia da tela
        void cancel() {
          _client?.close();
          _client = null;
        }
      }
      ```

    - **Exemplo de uso na View do Flutter (`ChatScreenState`):**

      ```dart
      StreamSubscription<String>? _streamSub;

      void sendMessage(String text) {
        final userMessage = ChatMessage(role: 'user', content: text);
        final assistantMessage = ChatMessage(role: 'assistant', content: '');

        setState(() {
          _messages.add(userMessage);
          _messages.add(assistantMessage);
          _isLoading = true;
        });

        _streamSub = _chatService
            .streamChat(messages: _messages.sublist(0, _messages.length - 1), token: userToken)
            .listen(
              (chunk) {
                setState(() {
                  // Concatena cada fragmento recebido em tempo real na última mensagem da IA
                  assistantMessage.content += chunk;
                });
              },
              onDone: () {
                setState(() => _isLoading = false);
              },
              onError: (error) {
                setState(() {
                  _isLoading = false;
                  assistantMessage.content = 'Erro ao receber resposta. Tente novamente.';
                });
              },
            );
      }

      @override
      void dispose() {
        _streamSub?.cancel();
        _chatService.cancel();
        super.dispose();
      }
      ```

    - **Vantagens para a Experiência do Usuário (UX):**
      1. **Latência percebida quase zero:** O usuário começa a ler a resposta em menos de 1 segundo.
      2. **Econômico em memória e CPU:** O stream decodifica diretamente em pedaços de texto leve.
      3. **Contexto contínuo:** Enviando `messages`, o assistente lembra das perguntas anteriores do usuário na mesma sessão.
      4. **Seguro contra travamentos:** Se o usuário fechar a tela, `_streamSub?.cancel()` e `client.close()` encerram o socket imediatamente no lado do cliente e do servidor.
