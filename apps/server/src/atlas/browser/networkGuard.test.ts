import { assert, describe, it } from "@effect/vitest";

import { isPrivateAddress, parseAllowedHosts } from "./networkGuard.ts";

describe("networkGuard", () => {
  it.each([
    "127.0.0.1",
    "10.0.0.8",
    "172.31.255.1",
    "192.168.1.1",
    "100.100.100.100",
    "169.254.169.254",
    "0.0.0.0",
    "::1",
    "::",
    "fe80::1%eth0",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:a00:1",
    "64:ff9b::a9fe:a9fe",
    "not an address",
  ])("keeps pages away from %s", (address) => {
    assert.isTrue(isPrivateAddress(address));
  });

  it.each(["93.184.215.14", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])(
    "lets pages reach %s",
    (address) => {
      assert.isFalse(isPrivateAddress(address));
    },
  );

  it("reads the hosts the operator allows, with or without a port", () => {
    assert.deepStrictEqual(
      parseAllowedHosts(" NAS.local:8443, 192.168.1.20, [fd00::1]:80 ,, user@host, a/b"),
      [
        { host: "nas.local", port: 8443 },
        { host: "192.168.1.20", port: undefined },
        { host: "fd00::1", port: 80 },
      ],
    );
  });
});
