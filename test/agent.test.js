import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createAzureProvisioner } from "../src/loja/azure.js";
import { DEFAULT_GALLERY_IMAGE } from "../src/loja/image.js";
import { agentUserData, applyAgentUserData } from "../src/services/agent-bootstrap.js";
import { readConfig } from "../src/config.js";

test("o userData leva a config da VM e a imagem do agente continua vazia", async () => {
  assert.equal(agentUserData({}), "");
  assert.equal(applyAgentUserData({ osProfile: undefined, location: "brazilsouth" }, {}).userData, undefined);
  const encoded = agentUserData({ secret: "segredo-da-vm", port: 7474, sunshineUser: "sun", sunshinePassword: "senha-local" });
  const parsed = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  assert.equal(parsed.AgentSecret, "segredo-da-vm");
  assert.equal(parsed.AgentPort, 7474);
  assert.equal(parsed.SunshineUser, "sun");
  assert.equal(parsed.SunshinePassword, "senha-local");
  assert.equal(parsed.WindowsUser, undefined);
  const withAccount = agentUserData({
    secret: "segredo-da-vm", port: 7474, sunshineUser: "sun", sunshinePassword: "senha-local",
    windowsUser: ".\\pc", windowsPassword: "uma-senha",
  });
  const account = JSON.parse(Buffer.from(withAccount, "base64").toString("utf8"));
  assert.equal(account.WindowsUser, "pc");
  assert.equal(account.WindowsPassword, "uma-senha");
  assert.equal(agentUserData({ secret: "segredo-da-vm", windowsUser: "DOMINIO\\pc", windowsPassword: "uma-senha" }) && JSON.parse(Buffer.from(agentUserData({ secret: "segredo-da-vm", windowsUser: "DOMINIO\\pc", windowsPassword: "uma-senha" }), "base64").toString("utf8")).WindowsUser, undefined);
  const parameters = applyAgentUserData({ location: "brazilsouth", storageProfile: { osDisk: { createOption: "FromImage" } } }, {
    agentSecret: "segredo-da-vm",
    agentPort: 7474,
    sunshineUser: "sun",
    sunshinePassword: "senha-local",
  });
  assert.equal(parameters.osProfile, undefined);
  assert.equal(parameters.userData, encoded);

  const recorded = [];
  const provisioner = createAzureProvisioner({
    azure: { subscriptionId: "sub", tenantId: "t", clientId: "c", clientSecret: "s" },
    agentSecret: "segredo-da-vm",
    agentPort: 7474,
    sunshineUser: "sun",
    sunshinePassword: "senha-local",
  }, {
    compute: { virtualMachines: { async beginCreateOrUpdateAndWait(_group, _name, body) { recorded.push(body); return { id: "/vm" }; } } },
  });
  await provisioner.vm({
    group: "REIDO7", names: { vm: "ignix1", disk: "os1" }, location: "brazilsouth", size: "Standard_NC4as_T4_v3",
    nicId: "/nic/1", imageId: DEFAULT_GALLERY_IMAGE, imageKind: "gallery", diskGb: 512, disk: "PremiumV2_LRS", spot: true,
  });
  assert.equal(recorded[0].osProfile, undefined);
  assert.equal(JSON.parse(Buffer.from(recorded[0].userData, "base64").toString("utf8")).AgentSecret, "segredo-da-vm");

  const folder = fs.readdirSync(path.join(process.cwd(), "agent"), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== "agent.config.json")
    .map((entry) => fs.readFileSync(path.join(process.cwd(), "agent", entry.name), "utf8"))
    .join("\n");
  assert.equal(folder.includes("segredo-da-vm"), false);
  assert.equal(folder.includes("senha-local"), false);
  const example = JSON.parse(fs.readFileSync(path.join(process.cwd(), "agent/agent.config.json"), "utf8"));
  assert.equal(example.AgentSecret, "");
  assert.equal(example.SunshinePassword, "");
  assert.equal(readConfig({ VM_WINDOWS_USER: ".\\pc", VM_WINDOWS_PASSWORD: "uma-senha" }).windowsUser, "pc");
  const auto = fs.readFileSync(path.join(process.cwd(), "agent/autologon.ps1"), "utf8");
  const running = fs.readFileSync(path.join(process.cwd(), "agent/agent.ps1"), "utf8");
  const install = fs.readFileSync(path.join(process.cwd(), "agent/install-agent.ps1"), "utf8");
  const prepare = fs.readFileSync(path.join(process.cwd(), "agent/prepare-snapshot.ps1"), "utf8");
  const guide = fs.readFileSync(path.join(process.cwd(), "agent/LEIA-ME.md"), "utf8");
  assert.match(auto, /LsaStorePrivateData/);
  assert.match(auto, /DefaultPassword/);
  assert.match(auto, /Remove-ItemProperty -Path \$winlogon -Name DefaultPassword/);
  assert.match(auto, /AutoAdminLogon/);
  assert.match(auto, /ForceAutoLogon/);
  assert.doesNotMatch(auto, /Set-ItemProperty[^\n]*DefaultPassword/);
  assert.doesNotMatch(auto, /New-Item -Path \$winlogon -Force/);
  assert.doesNotMatch(auto, /LockWorkStation/);
  assert.match(running, /Watch-ConsoleLogon/);
  assert.doesNotMatch(running, /shutdown\.exe/);
  assert.match(running, /if \(\$null -eq \$pending\)/);
  assert.match(running, /KeepAlive = \$false/);
  assert.match(running, /Erro no listener/);
  assert.match(running, /WindowsUser/);
  assert.doesNotMatch(running, /LockWorkStation/);
  assert.match(install, /WindowsUser/);
  assert.match(install, /WindowsPassword/);
  assert.doesNotMatch(prepare, /Disable-IgnixAutologon/);
  assert.match(prepare, /agent\.config\.json/);
  assert.match(prepare, /screenshot\.jpg/);
  assert.match(prepare, /autologon-restart\.json/);
  assert.match(guide, /segredo LSA/);
  assert.match(guide, /autologon fica na imagem/);
  assert.match(guide, /senha antiga/);
  assert.match(guide, /não bloqueia a tela/);
  assert.match(running, /Test-IgnixAutologonConfigured/);
});
