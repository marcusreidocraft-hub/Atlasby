# Agente da VM — IGNIX CLOUD

O agente fica dentro da VM Windows. O bot libera o PIN do Moonlight e o agente entrega esse PIN ao Sunshine local. A conversa usa `Authorization: Bearer` com o mesmo `AGENT_SECRET` do bot. A porta padrão é TCP `7474`.

A imagem não leva segredo, identificador de máquina nem PIN. Cada VM criada a partir da snapshot se configura sozinha na primeira inicialização.

## Instalar

1. Instale o Sunshine e anote o usuário e a senha do painel web.
2. Copie esta pasta `agent` para a VM.
3. Abra o PowerShell como Administrador dentro da pasta e execute:

```powershell
.\install-agent.ps1 -AgentSecret "o mesmo do bot" -SunshineUser "usuario" -SunshinePassword "senha"
```

O instalador copia o agente para `C:\ProgramData\IgnixCloudPC\`, abre a porta no firewall e registra a tarefa **Ignix Cloud PC Agent**. Ela sobe com o Windows, como SYSTEM, e reinicia um minuto depois se o processo cair. Se a VM ainda tiver print, bloqueio ou logon automático de uma instalação antiga, o instalador remove essas tarefas, esses arquivos e apaga o segredo LSA `DefaultPassword`.

O arquivo `agent.config.json` desta pasta é só um modelo vazio. Não preencha esse arquivo na cópia que entra na imagem.

## Testar

Na própria VM, com a config já presente:

```powershell
Invoke-RestMethod http://127.0.0.1:7474/health -Headers @{ Authorization = "Bearer o mesmo do bot" }
```

A resposta esperada traz `ok: true`. No Discord, use **Liberar PIN** com a VM ligada. O bot envia os 4 dígitos para `POST /pin`. **Desparear dispositivos** chama `POST /unpair-all`.

Se a resposta for que o agente não respondeu, confira se a tarefa está em execução e se a porta 7474 está aberta.

## Limpar antes da snapshot

1. No Sunshine, despareie os aparelhos.
2. Na pasta do agente, como Administrador, execute `.\prepare-snapshot.ps1`.
3. O script apaga a config, o registro da VM e o log. A tarefa do Windows fica instalada.
4. Confira que `C:\ProgramData\IgnixCloudPC\agent.config.json` não existe.
5. Capture a snapshot ou a imagem da galeria.

## Primeira inicialização de cada VM nova

A tarefa sobe com o Windows. O agente lê o identificador desta VM na Azure. Se achar config copiada de outra máquina, descarta. Depois procura, nesta ordem:

1. Config já gravada nesta VM.
2. Config antiga em `C:\ProgramData\AtlasCloudPC\agent.config.json`, se a VM já usava o agente anterior.
3. O userData da VM, em JSON codificado em base64, com `AgentSecret`, `SunshineUser` e `SunshinePassword`.
4. As tags `ignix-agent-secret`, `ignix-sunshine-user` e `ignix-sunshine-password`.

Quando encontra a config, grava só nesta VM e registra o identificador. Sem config, ele espera e tenta de novo. Não precisa colocar segredo na imagem.

O bot, ao criar uma VM, grava esse userData quando `AGENT_SECRET` está definido. `SUNSHINE_USER` e `SUNSHINE_PASSWORD` são opcionais e entram no mesmo userData. Quem cria a VM direto na Azure pode colar o mesmo JSON no userData.

## Porta no NSG

Libere entrada TCP `7474` só para o endereço de saída do bot. As portas do Moonlight e do RDP continuam as que o grupo de segurança já abre.

## Desinstalar

Como Administrador: `.\uninstall-agent.ps1`. O script também desliga o logon automático antigo. O Sunshine não é removido.
