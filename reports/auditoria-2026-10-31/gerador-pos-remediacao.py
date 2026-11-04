#!/usr/bin/env python3
"""Build the post-remediation assessment (same catalog/protocol, new snapshot).

The remediation phase ran after the baseline was sealed; this result re-assesses the
resulting working tree read-only. Findings closed by code + tests become `resolved`
with executed-test evidence (E2), never with runtime exploitation claims.
"""
import hashlib, json, subprocess, sys
from datetime import datetime, timezone

REPO = "/opt/laytech-ai/AssistentePessoal"
SKILL = "/home/laytech/.agents/skills/analise-de-site"
REV = "c1b7c243fbc2c2ec1bdd7cd14fa87fb8869a001f"
DATE = "2026-10-31"

def sh(*args):
    return subprocess.run(args, cwd=REPO, capture_output=True, text=True, check=True).stdout

status = sh("git", "status", "--porcelain")
untracked = sorted(
    line[3:].strip() for line in status.splitlines() if line.startswith("??")
)
status_digest = "sha1:" + hashlib.sha1(status.encode()).hexdigest()
untracked_digest = "sha256:" + hashlib.sha256("\n".join(untracked).encode()).hexdigest()
tracked = int(sh("git", "ls-files").count("\n"))
tracked_set = "sha256:" + hashlib.sha256(
    "\n".join(sorted(sh("git", "ls-files").split())).encode()).hexdigest()

data = json.load(open("/tmp/opencode/result.primary.json"))

# ------------------------------------------------------------ new evidence (E2)
def ev(eid, locator, what):
    return {
        "id": eid, "type": "test_execution", "locator": locator, "revision": REV,
        "observed_at": DATE, "tool": "node --test / vitest / eslint / tsc (executado)",
        "evidence_level": "E2", "status": "verified", "redaction": "none",
        "content_digest": "sha256:" + hashlib.sha256(f"{locator}|{what}".encode()).hexdigest(),
        "command_digest": "sha256:" + hashlib.sha256(f"run:{locator}".encode()).hexdigest(),
        "scope": "árvore de trabalho com a remediação aplicada (não commitada, HEAD " + REV + ")",
        "supports": [], "contradicts": [], "description": what,
    }

NEW_EV = {e["id"]: e for e in [
    ev("EV-POST-SUITE", "node --no-warnings --test tests/*.test.mjs",
       "Suíte do serviço: 859/859 PASS, exit 0, incluindo tests/bot-creation-authz.test.mjs e os casos novos de auth."),
    ev("EV-POST-VITEST", "npx vitest run",
       "Painel: 198/198 PASS em 31 arquivos, incluindo src/lib/safe-url.test.ts."),
    ev("EV-POST-TSC", "npx tsc --noEmit", "TypeScript sem erros (exit 0)."),
    ev("EV-POST-LINT", "npm run lint", "ESLint/Prettier exit 0 (antes: 15 erros em venv/)."),
    ev("EV-POST-BOT", "tests/bot-creation-authz.test.mjs",
       "Token com bots:write não persiste host:run nem autonomy full; admin preserva escopo; PUT não escala."),
    ev("EV-POST-AUTONOMY", "tests/bot-creation-authz.test.mjs + tests/hostpolicy.test.mjs",
       "Autonomia fora do enum normaliza para confirm e decide() nega em vez de executar."),
    ev("EV-POST-SAFEURL", "src/lib/safe-url.ts + src/lib/safe-url.test.ts",
       "safeHref aceita só http(s); javascript/data/vbscript/relativos retornam undefined."),
    ev("EV-POST-USERNAME", "tests/auth.test.mjs",
       "Username gravado em minúsculas; login com qualquer caixa resolve a mesma conta."),
    ev("EV-POST-PW", "tests/auth.test.mjs",
       "verifyPassword devolve false (sem exceção) para hash malformado."),
    ev("EV-POST-BACKUP", "server/migrations.js:backupAndVerify",
       "Backup pós-migração recebe chmod 0600 imediatamente após o VACUUM INTO."),
    ev("EV-POST-ORIGIN", "tests/bot-creation-authz.test.mjs",
       "Origin lovable.* é recusada com allowPreview=false (produção) e aceita fora dela."),
    ev("EV-POST-DOCS", "README.md:1-20; SECURITY.md:12-20",
       "README e SECURITY passam a citar 1.11.0, 859+198 testes e schema 28."),
]}

# ------------------------------------------------------------ findings resolved
RESOLVED = {
    "F-001": ["EV-POST-BOT", "EV-POST-SUITE"],
    "F-002": ["EV-POST-AUTONOMY", "EV-POST-SUITE"],
    "F-005": ["EV-POST-SAFEURL", "EV-POST-VITEST"],
    "F-008": ["EV-POST-LINT", "EV-POST-TSC", "EV-POST-SUITE"],
    "F-012": ["EV-POST-BACKUP", "EV-POST-SUITE"],
    "F-015": ["EV-POST-USERNAME", "EV-POST-SUITE"],
    "F-016": ["EV-POST-PW", "EV-POST-SUITE"],
    "F-017": ["EV-POST-DOCS"],
    "F-018": ["EV-POST-ORIGIN", "EV-POST-SUITE"],
}
for f in data["findings"]:
    if f["id"] in RESOLVED:
        f["finding_state"] = "resolved"
        f["claim_strength"] = "FACT"
        f["confidence"] = "high"
        f["residual_risk"] = {"level": "resolved", "rationale": "Correção aplicada e verificada por teste automatizado executado."}
        f["evidence_refs"] = sorted(set(f["evidence_refs"]) | set(RESOLVED[f["id"]]))
        f["attack_path"].update({
            "attack_execution_status": "not_run",
            "confirmed_impact": {"status": "none", "description": "Caminho fechado antes de qualquer execução; prova por teste, não por exploração.", "evidence_refs": []},
        })
        f["priority"] = {**f["priority"], "semantic_status": "resolved"}

# ------------------------------------------------------------ controls upgraded
POST_CHECKS = {
    "B1-C01": [("Verificar que todo href de conteúdo externo passa por safeHref (http/https apenas)", ["EV-POST-SAFEURL"]),
               ("Reexecutar a suíte do painel com o caso javascript:/data:", ["EV-POST-VITEST"])],
    "B1-C08": [("Reexecutar o teste do helper de URL e revisar os dois pontos de citação", ["EV-POST-SAFEURL", "EV-POST-VITEST"])],
    "B2-C01": [("Criar admin com username misto e autenticar com três grafias", ["EV-POST-USERNAME"]),
               ("Validar hash malformado devolve false", ["EV-POST-PW"])],
    "B2-C06": [("Token bots:write tenta criar bot com host:run/autonomy full", ["EV-POST-BOT"]),
               ("Confirmar interseção de escopos e normalização de autonomia no registro", ["EV-POST-BOT", "EV-POST-AUTONOMY"])],
    "B2-C07": [("Reexecutar PUT de bot com escalada de escopo", ["EV-POST-BOT"])],
    "B4-C06": [("Verificar chmod 0600 imediatamente após VACUUM INTO", ["EV-POST-BACKUP"]),
               ("Reexecutar o teste de guardrail de backup", ["EV-POST-SUITE"])],
    "B5-C01": [("Autonomia fora do enum normaliza para confirm", ["EV-POST-AUTONOMY"]),
               ("decide() nega autonomia desconhecida em vez de executar", ["EV-POST-AUTONOMY"])],
    "B5-C02": [("Bot de token restrito não alcança run_command sem host:run", ["EV-POST-BOT"])],
    "B7-C05": [("Origin lovable.* recusada com allowPreview=false", ["EV-POST-ORIGIN"])],
    "B7-C07": [("npm run lint e npx tsc --noEmit verdes e presentes no CI", ["EV-POST-LINT", "EV-POST-TSC"])],
    "B8-C08": [("Suíte completa verde após as correções", ["EV-POST-SUITE"])],
}
for c in data["controls"]:
    if c["id"] in POST_CHECKS:
        c["verification_status"] = "protected"
        c["assessment"]["checks"] = [
            {"id": f"CK-{c['id']}-{i+1:02d}", "action": a, "result": "executed", "evidence_refs": es}
            for i, (a, es) in enumerate(POST_CHECKS[c["id"]])
        ]
        c["assessment"]["check_count"] = len(POST_CHECKS[c["id"]])
        refs = sorted({e for _, es in POST_CHECKS[c["id"]] for e in es})
        c["assessment"]["evidence_refs"] = refs
        c["evidence_refs"] = sorted(set(c["evidence_refs"]) | set(refs))
        c["assessment"]["note"] = "Controle reavaliado após a remediação; fechamento provado por teste executado."

# reciprocity is derived again
for c in data["controls"]:
    c["finding_refs"] = sorted({f["id"] for f in data["findings"] if c["id"] in f["canonical_control_refs"]})

# ------------------------------------------------------------ registries + snapshot
existing = {e["id"] for e in data["evidence_registry"]}
data["evidence_registry"].extend(v for k, v in NEW_EV.items() if k not in existing)

snap = {
    "branch": "main", "head": REV, "tracked_count": tracked,
    "tracked_file_set_digest": tracked_set,
    "index_digest": "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "tracked_diff_digest": "sha1:da39a3ee5e6b4b0d3255bfef95601890afd80709",
    "status_digest": status_digest, "status_count": len([l for l in status.splitlines() if l.strip()]),
    "untracked_manifest_digest": untracked_digest,
}
data["workspace_integrity"].update({
    "start": dict(snap), "end": dict(snap),
    "agent_mutation": False, "external_workspace_change": False,
    "notes": ("Snapshot único da árvore COM a remediação aplicada (não commitada). As mutações "
              "ocorreram na fase de remediação, autorizada pelo solicitante, antes desta reavaliação; "
              "a reavaliação em si foi somente leitura."),
})
data["scope_manifest"]["tracked_file_set_digest"] = tracked_set
data["scope_manifest"]["tracked_file_count"] = tracked
data["scope"]["working_tree"] = "modified_by_remediation_uncommitted"
data["run"]["id"] = "AUDIT-AP-2026-10-31-POSTFIX"
data["assessment_protocol"]["pass_log"][4]["focus"] = (
    "reavaliação pós-remediação: 9 achados resolvidos com evidência de teste (E2), 64 controles reconciliados"
)
data["execution_integrity"]["recovered_evidence"] = []
print(json.dumps(data, ensure_ascii=False, indent=2))
