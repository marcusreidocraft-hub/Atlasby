# Agente da VM — IGNIX CLOUD

O agente fica dentro da VM Windows. O bot libera o PIN do Moonlight e o agente entrega esse PIN ao Sunshine local. A conversa usa `Authorization: Bearer` com o mesmo `AGENT_SECRET` do bot. A porta padrão é TCP `7474`.

A imagem não leva segredo, identificador de máquina nem PIN. Cada VM criada a partir da snapshot se configura sozinha na primeira inicialização.

## Instalar na VM que vai virar a imagem

1. Instale o Sunshine e anote o usuário e a senha do painel web.
2. Copie esta pasta `agent` para a VM.
3. Abra o PowerShell como Administrador dentro da pasta e execute `.\install-agent.ps1`.
4. O instalador copia o agente para `C:\ProgramData\IgnixCloudPC\`, abre a porta no firewall do Windows e registra a tarefa **Ignix Cloud PC Agent**. Ela sobe com o Windows, como SYSTEM, e reinicia um minuto depois se o processo cair.
5. Para testar só nesta VM, antes da imagem, pode informar os dados na hora: `.\install-agent.ps1 -AgentSecret "o mesmo do bot" -SunshineUser "usuario" -SunshinePassword "senha"`. Isso grava a config apenas nesta máquina.

O arquivo `agent.config.json` desta pasta é só um modelo vazio. Não preencha esse arquivo na cópia que entra na imagem.

## Testar

Na própria VM, com a config já presente:

```powershell
Invoke-RestMethod http://127.0.0.1:7474/health -Headers @{ Authorization = "Bearer o mesmo do bot" }
```

A resposta esperada traz `ok: true`. No Discord, use **Liberar PIN** com a VM ligada. O bot envia os 4 dígitos para `POST /pin`. **Desparear dispositivos** chama `POST /unpair-all`.

Um administrador pede o print com `/tela`. O bot chama `GET /screenshot` com o mesmo Bearer. A resposta é um JPEG comprimido da tela principal. O arquivo não fica na VM nem no log.

## Print da tela

O agente que escuta a porta 7474 sobe como SYSTEM, na sessão 0. Essa sessão não enxerga a área de trabalho. Quem tira o print é o `capture.ps1`, aberto na sessão certa.

Com alguém logado, no console ou no RDP, conectado ou só desconectado, o serviço inicia o helper sozinho nessa sessão (`WTSQueryUserToken` e `CreateProcessAsUser`, desktop `winsta0\default`). Não precisa sair da conta e entrar de novo depois de instalar. O instalador também pede para o agente abrir o helper nas sessões que já estão abertas. A tarefa **Ignix Cloud PC Capture** continua no logon, para a próxima entrada.

Sem ninguém logado, o Windows entra de novo na conta local. O autologon é configurado antes da snapshot, com `.\install-agent.ps1 -WindowsUser "conta" -WindowsPassword "senha"`. A senha fica no segredo LSA `DefaultPassword`, do mesmo jeito que o Autologon da Sysinternals, e o registro não recebe `DefaultPassword`. `AutoAdminLogon` e `ForceAutoLogon` ficam ligados, então sair da conta faz o Windows entrar de novo sem reiniciar a VM. Todas as VMs criadas dessa imagem usam a mesma senha do Windows.

Se a sessão não aparecer, o agente não reinicia o Windows nem a VM. O logon automático do Windows é quem entra de novo. Enquanto a área de trabalho não existe, vale a imagem de estado. `/health` responde na hora e não espera o print nem o logon.

O agente não bloqueia a tela depois do logon automático. A tela de bloqueio costuma sair preta no print, e o monitoramento perderia a área de trabalho. A VM não tem console físico. Quem entra por RDP continua usando a senha da conta.

Se o logon automático não estiver configurado, o helper sobe como SYSTEM no desktop `winsta0\Winlogon` da sessão do console e tenta a tela de entrada. Se a captura falhar, sair preta, não houver GPU ou não houver sessão, o agente devolve um JPEG roxo da IGNIX CLOUD com o hostname, "Nenhum usuário logado" ou "Tela bloqueada", a hora, a CPU e a RAM. `/tela` e o monitoramento mostram essa imagem.

Desconectar o RDP sem sair da conta deixa a sessão viva, mas o Windows pode parar de desenhar a área de trabalho. O print sai preto por isso. Só nesse caso, com a sessão já desconectada e fora do console, o agente usa `tscon` para levar essa sessão ao console. Isso não encerra a conta nem mexe numa sessão de RDP que ainda está conectada. Quando a pessoa entra de novo, o Windows devolve a mesma sessão. Se mesmo assim a tela continuar preta, vale a imagem de estado, com o texto "Tela bloqueada".

O print não entra na imagem. `prepare-snapshot.ps1` apaga qualquer JPEG temporário.

Se a resposta for que o agente não respondeu, confira se a tarefa está em execução e se a porta 7474 está aberta.

## Limpar antes da snapshot

1. No Sunshine, despareie os aparelhos.
2. Na pasta do agente, como Administrador, execute `.\prepare-snapshot.ps1`.
3. O script apaga a config do agente, o registro da VM, o log e os prints. O autologon fica na imagem, com o segredo LSA. A tarefa do Windows também fica instalada.
4. Confira que `C:\ProgramData\IgnixCloudPC\agent.config.json` não existe.
5. Capture a snapshot ou a imagem da galeria.

## Primeira inicialização de cada VM nova

A tarefa sobe com o Windows. O agente lê o identificador desta VM na Azure. Se achar config copiada de outra máquina, descarta. Depois procura, nesta ordem:

1. Config já gravada nesta VM.
2. Config antiga em `C:\ProgramData\AtlasCloudPC\agent.config.json`, se a VM já usava o agente anterior.
3. O userData da VM, em JSON codificado em base64, com `AgentSecret`, `SunshineUser`, `SunshinePassword` e, se existirem, `WindowsUser` e `WindowsPassword`.
4. As tags `ignix-agent-secret`, `ignix-sunshine-user` e `ignix-sunshine-password`.

Quando encontra a config, grava só nesta VM e registra o identificador. Sem config, ele espera e tenta de novo. Não precisa colocar segredo na imagem.

O bot, ao criar uma VM, grava esse userData quando `AGENT_SECRET` está definido. `SUNSHINE_USER` e `SUNSHINE_PASSWORD` são opcionais e entram no mesmo userData. `VM_WINDOWS_USER` e `VM_WINDOWS_PASSWORD` são opcionais. Se os dois vierem no userData, o agente troca o segredo LSA na primeira inicialização. Se não vierem, a VM continua com o usuário e a senha que já estavam na imagem.

Se a conta local for recriada, ou se a senha do Windows mudar depois (extensão VMAccess, troca de senha no painel ou na Azure), o segredo LSA continua com a senha antiga. O logon automático falha, a tela de entrada aparece e o print cai na imagem de estado até o segredo ser atualizado. Para atualizar, rode de novo `.\install-agent.ps1 -WindowsUser "conta" -WindowsPassword "senha nova"` ou coloque a senha nova no userData e reinicie a VM. A imagem da galeria não traz perfil de sistema, então a Azure não troca essa senha ao criar a VM.

## Uso proibido

A imagem já bloqueia site adulto, torrent e pirataria de jogos, e também programas como qBittorrent, uTorrent, BitTorrent, Deluge e Transmission. A lista fica em `C:\ProgramData\IgnixCloudPC\block`. O usuário comum não consegue gravar nela. Se alguém alterar o arquivo `hosts` ou a lista principal, a tarefa **Ignix Cloud PC Guard** reescreve os dois.

`extra-domains.txt` e `extra-processes.txt` são as listas extras. Elas não são reescritas pela imagem.

Quando há uma tentativa, o agente mata o processo ou responde o site em `127.0.0.1`, anota data, hora, tipo e alvo, tira um print se a sessão do usuário existir e avisa o bot em `POST /agent/v1/violation`. O bot registra o histórico, manda mensagem privada ao cliente, avisa o canal de logs e, no padrão, desliga a VM na Azure.

`BLOCK_ACTION=shutdown` é o padrão. `BLOCK_ACTION=warn` é o modo de teste: bloqueia e avisa, sem desligar. A URL do bot entra no userData da VM (`BotUrl`), junto com o segredo. Sem essa URL, o evento fica só no log local `events.log`.

O aviso no Discord sai no canal de alertas. Um administrador define com `/configurar canal-alertas`. Se ninguém definir, vale `ALERT_CHANNEL_ID`. A mensagem traz o print, o cliente, a VM, o IP, a região, o tamanho, CPU, RAM, disco, GPU, sistema, hostname, tempo ligado, o que foi tentado, a categoria e se a VM foi desligada ou só avisada. Os botões Ligar de novo, Ver histórico e Banir cliente são só para administrador.

O agente manda esses dados no mesmo aviso: uso de CPU, RAM total e em uso, disco, GPU, sistema, hostname, tempo ligado, caminho do processo e a categoria.

## Monitoramento

A cada 2 minutos o bot pede `GET /stats` e `GET /screenshot` de cada VM ligada. O intervalo muda com `MONITOR_INTERVAL_SECONDS`. O canal é outro, se quiser: `/configurar canal-monitoramento`, ou `MONITOR_CHANNEL_ID`. `/configurar monitoramento` liga e desliga.

Cada VM tem uma mensagem só. O ciclo seguinte edita essa mensagem, em vez de publicar outra. A fila espera um pouco entre uma VM e a seguinte. VM desligada, ou agente sem resposta, aparece como offline. VM ligada com o agente no ar e sem área de trabalho aparece como **online, sem tela**, com a imagem de estado. A mensagem é roxa, da IGNIX CLOUD, com o print, o cliente, o plano, o nome, o IP, CPU, RAM, disco, tempo ligado e a hora.

Desconectar o RDP sem sair da conta não desliga o bloqueio. Ele sobe com o Windows, como SYSTEM.

## Porta no NSG

Libere entrada TCP `7474` só para o endereço de saída do bot. As portas do Moonlight e do RDP continuam as que o grupo de segurança já abre.

## VMs que já usam o agente antigo

Não é obrigatório reinstalar. O bot continua chamando `GET /health`, `POST /pin` e `POST /unpair-all` com o mesmo Bearer. Uma VM antiga segue funcionando.

Para trocar o programa, execute `.\install-agent.ps1` nessa VM. O print e o logon automático exigem esse instalador de novo: `.\install-agent.ps1 -AgentSecret "o mesmo do bot" -WindowsUser "conta" -WindowsPassword "senha"`. Se a config já está na VM, `.\install-agent.ps1` sozinho atualiza os arquivos e conserva o segredo. Não precisa sair e entrar de novo. Se a config antiga ainda estiver em `C:\ProgramData\AtlasCloudPC\agent.config.json`, o agente novo usa esse arquivo. `.\uninstall-agent.ps1` remove a tarefa e a pasta nova. `-RemoveLegacy` também apaga a pasta antiga.

## Desinstalar

Como Administrador: `.\uninstall-agent.ps1`. O Sunshine não é removido.
