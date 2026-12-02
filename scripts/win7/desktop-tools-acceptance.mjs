import assert from "node:assert/strict";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function checkReportFilter(page, output) {
  const attention = page.getByTestId("system-self-test-attention");
  const rows = page.locator("[data-self-test-status]");
  const statuses = () => rows.evaluateAll((items) => items.map((el) => el.dataset.selfTestStatus));
  const all = await statuses();
  assert.ok(all.includes("pass"));
  assert.ok(all.some((status) => status !== "pass"));
  await attention.click();
  assert.equal(await attention.getAttribute("aria-pressed"), "true");
  assert.deepEqual(
    await statuses(),
    all.filter((status) => status !== "pass"),
  );
  assert.equal(await page.getByTestId("system-self-test-export").isEnabled(), true);
  await page.getByTestId("system-self-test-run").scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(output, "self-test-attention-zh.png") });
  await attention.press("Space");
  assert.deepEqual(await statuses(), all);
}

export async function checkMavenProject(page, output) {
  const pick = page.getByTestId("maven-project-file");
  const result = page.getByTestId("maven-project-result");
  const error = page.getByTestId("maven-project-error");
  const choose = (content) =>
    pick.setInputFiles({
      name: "pom.xml",
      mimeType: "application/xml",
      buffer: Buffer.from(content),
    });
  const declaration = "<modelVersion>4.0.0</modelVersion><artifactId>库存服务</artifactId>";
  const sample =
    '<project xmlns="http://maven.apache.org/POM/4.0.0">' +
    declaration +
    "<parent><groupId>cn.example</groupId><artifactId>parent</artifactId><version>1.8</version></parent><packaging>pom</packaging>" +
    "<properties><maven.compiler.target>1.8</maven.compiler.target></properties>" +
    "<modules><module>仓库接口</module></modules>" +
    "<dependencyManagement><dependencies><dependency><groupId>org.example</groupId><artifactId>managed-only</artifactId><version>1.0</version></dependency><dependency><groupId>org.example</groupId><artifactId>api</artifactId><version>1.0</version></dependency></dependencies></dependencyManagement>" +
    "<dependencies><dependency><groupId>org.example</groupId><artifactId>api</artifactId></dependency></dependencies></project>";
  for (const invalid of [
    "<settings/>",
    "<project>",
    '<project xmlns="urn:other">' + declaration + "</project>",
    "<!DOCTYPE project><project>" + declaration + "</project>",
    " ".repeat(1024 * 1024 + 1),
  ]) {
    await choose(invalid);
    await error.waitFor();
    assert.equal(await result.count(), 0);
  }
  const many = Array.from({ length: 55 }, (_, i) => "<module>module-" + i + "</module>").join("");
  await choose("<project>" + declaration + "<modules>" + many + "</modules></project>");
  await result.getByText("module-49", { exact: true }).waitFor();
  assert.equal(await result.getByText("module-50", { exact: true }).count(), 0);
  assert.match(await result.innerText(), /55/);
  assert.match(await result.innerText(), /jar/);
  await choose(sample);
  await result.getByText("cn.example:库存服务:1.8", { exact: true }).waitFor();
  const body = await result.innerText();
  for (const value of ["仓库接口", "org.example:api", "maven.compiler.target", "pom", "未声明"])
    assert.ok(body.includes(value), value);
  assert.doesNotMatch(body, /managed-only|module-49/);
  await result.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(output, "maven-project-zh.png") });
}

export async function checkMemoryView(manager, output) {
  await manager.bringToFront();
  await manager.getByRole("tab", { name: "内存", exact: true }).click();
  const group = manager.getByTestId("resource-manager-group-base");
  const rows = group.getByTestId("resource-manager-process-row");
  await rows.first().waitFor();
  await manager.getByRole("button", { name: "暂停采样", exact: true }).click();
  const resume = manager.getByRole("button", { name: "继续采样", exact: true });
  await resume.waitFor();
  const values = await rows.evaluateAll((els) =>
    els.map((el) => el.lastElementChild.textContent.trim()),
  );
  const units = ["B", "KB", "MB", "GB", "TB"];
  const bytes = values.map((v) => {
    if (v === "—") return -1;
    const [amount, unit] = v.split(" ");
    assert.ok(units.includes(unit), v);
    return Number(amount) * 1024 ** units.indexOf(unit);
  });
  assert.deepEqual(
    bytes,
    [...bytes].sort((a, b) => b - a),
  );
  const frame = await group.innerText();
  await delay(1300);
  assert.equal(await group.innerText(), frame);
  await manager.screenshot({ path: join(output, "resource-manager-memory-zh.png") });
  await resume.press("Space");
  await manager.getByRole("button", { name: "暂停采样", exact: true }).waitFor();
}
