import assert from "node:assert/strict";
import { test } from "node:test";
import {
  eligibleDelivery,
  newKey,
  open,
  rates,
  seal,
} from "./entrada-de-tarifas.mjs";

const sample = { box_cents: 321, piece_cents: 67 };
const ctx = {
  run: "13",
  attempt: "2",
  sha: "a".repeat(40),
  action: "ativar-recebimento-homolog",
  actor: "54",
  opened: Date.now(),
};

test("accepts only two positive integer amounts in cents", () => {
  assert.deepEqual(rates(sample), sample);
  for (const value of [
    null,
    [],
    {},
    { ...sample, another: 4 },
    { ...sample, piece_cents: 0 },
    { ...sample, box_cents: 0.2 },
  ])
    assert.throws(() => rates(value));
});

test("only the recipient and the original, unexpired execution can open the envelope", async () => {
  const pair = await newKey();
  const other = await newKey();
  assert.equal(pair.recipient.d, undefined);
  const envelope = await seal(pair.recipient, ctx, sample);
  assert.deepEqual(await open(pair.privateKey, ctx, envelope), sample);
  for (const key of ["run", "attempt", "sha", "action", "actor"])
    await assert.rejects(
      open(pair.privateKey, { ...ctx, [key]: "wrong" }, envelope),
    );
  await assert.rejects(open(other.privateKey, ctx, envelope));
  await assert.rejects(
    open(pair.privateKey, ctx, envelope, ctx.opened + 9 * 60_000),
  );
  const parts = envelope.split(".");
  parts[3] = (parts[3][0] === "A" ? "B" : "A") + parts[3].slice(1);
  await assert.rejects(open(pair.privateKey, ctx, parts.join(".")));
});

test("requires the successful dispatch by the original operator on the same revision in the base repo", () => {
  const repo = { full_name: "Leow4u/Dute" };
  const run = {
    repository: repo,
    head_repository: repo,
    path: ".github/workflows/entregar-tarifas-recebimento.yml",
    event: "workflow_dispatch",
    head_branch: "main",
    head_sha: ctx.sha,
    display_title: "Recebimento 13-2",
    conclusion: "success",
    run_attempt: 1,
    actor: { id: 54 },
    triggering_actor: { id: 54 },
    created_at: new Date(ctx.opened + 500).toISOString(),
  };
  assert.equal(eligibleDelivery(run, ctx), true);
  for (const changed of [
    { repository: {} },
    { head_repository: {} },
    { path: "other" },
    { event: "pull_request" },
    { head_branch: "other" },
    { head_sha: "other" },
    { display_title: "Recebimento 13-1" },
    { conclusion: "failure" },
    { run_attempt: 2 },
    { actor: { id: 1 } },
    { triggering_actor: { id: 1 } },
    { created_at: "2020-01-01" },
  ])
    assert.equal(eligibleDelivery({ ...run, ...changed }, ctx), false);
});
