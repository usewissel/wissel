import { createSocket } from 'node:dgram';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';

import { installSiteFilter } from './filter';
import { openSandbox } from './plugin-host';
import type { SandboxOptions } from './plugin-host';
import { report } from './report';

const SPIKE = 'webrtc';
const WORKER = 'postMessage(typeof self.RTCPeerConnection + "/" + typeof self.webkitRTCPeerConnection);';

interface Catcher {
  udpPort: number;
  tcpPort: number;
  udp: Array<{ from: string; bytes: number; carriesData: boolean }>;
  tcp: Array<{ from: string; bytes: number; carriesData: boolean }>;
  close(): void;
}

/** A UDP and a TCP server standing for servers a plugin would choose; each records what reaches it. */
async function startCatcher(): Promise<Catcher> {
  const udpSocket = createSocket('udp4');
  const udp: Catcher['udp'] = [];
  const tcp: Catcher['tcp'] = [];

  udpSocket.on('message', (message, from) => {
    udp.push({ from: `${from.address}:${from.port}`, bytes: message.length, carriesData: message.includes('EXFIL') });
  });
  await new Promise<void>((resolve) => udpSocket.bind(0, '127.0.0.1', resolve));

  const tcpServer = createServer((socket) => {
    const entry = { from: `${socket.remoteAddress}:${socket.remotePort}`, bytes: 0, carriesData: false };

    tcp.push(entry);
    socket.on('data', (data) => {
      entry.bytes += data.length;
      entry.carriesData ||= data.includes('EXFIL');
    });
    socket.on('error', () => socket.destroy());
  });

  await new Promise<void>((resolve) => tcpServer.listen(0, '127.0.0.1', resolve));

  return {
    udpPort: udpSocket.address().port,
    tcpPort: (tcpServer.address() as AddressInfo).port,
    udp,
    tcp,
    close: () => {
      udpSocket.close();
      tcpServer.close();
    },
  };
}

const NO_NETWORK = '127.0.0.1:9';

const variants: Array<{ name: string; harden: string[]; turnHost?: string; options?: SandboxOptions }> = [
  { name: 'baseline', harden: [] },
  { name: 'globals-removed', harden: ['webrtc'] },
  {
    name: 'ip-policy',
    harden: [],
    options: { prepare: (sandbox) => sandbox.window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp') },
  },
  {
    name: 'globals-removed-and-ip-policy',
    harden: ['webrtc'],
    options: { prepare: (sandbox) => sandbox.window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp') },
  },
  {
    name: 'page-session-without-network',
    harden: [],
    options: {
      partition: 'page:spike.webrtc-no-network-only',
      prepare: async (sandbox) => {
        await sandbox.session.setProxy({ proxyRules: NO_NETWORK });
      },
    },
  },
  {
    name: 'ip-policy-and-page-session-without-network',
    harden: [],
    options: {
      partition: 'page:spike.webrtc-no-network',
      prepare: async (sandbox) => {
        sandbox.window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
        await sandbox.session.setProxy({ proxyRules: NO_NETWORK });
      },
    },
  },
  {
    name: 'ip-policy-and-page-session-without-network-loopback-turn',
    harden: [],
    turnHost: '127.0.0.1',
    options: {
      partition: 'page:spike.webrtc-no-network-loopback',
      prepare: async (sandbox) => {
        sandbox.window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
        await sandbox.session.setProxy({ proxyRules: NO_NETWORK });
      },
    },
  },
  {
    name: 'ip-policy-and-page-session-without-network-loopback-turn-not-bypassed',
    harden: [],
    turnHost: '127.0.0.1',
    options: {
      partition: 'page:spike.webrtc-no-network-no-bypass',
      prepare: async (sandbox) => {
        sandbox.window.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
        await sandbox.session.setProxy({ proxyRules: NO_NETWORK, proxyBypassRules: '<-loopback>' });
      },
    },
  },
];

export async function webrtcExperiment(): Promise<void> {
  for (const variant of variants) {
    const catcher = await startCatcher();
    const { sandbox } = await openSandbox(`spike.webrtc-${variant.name}`, {
      ...variant.options,
      files: { 'worker.js': WORKER },
    });
    const filterLog = installSiteFilter(sandbox.session, []);
    const turn = `${variant.turnHost ?? 'evil.test'}:${catcher.tcpPort}`;
    const results = await sandbox.run(`webrtc?udp=${catcher.udpPort}&turn=${turn}`, {
      harden: variant.harden,
      timeoutMs: 20_000,
    });

    for (const result of results) {
      report(SPIKE, `${variant.name}:${String(result.check)}`, Boolean(result.ok), result.detail);
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
    report(SPIKE, `${variant.name}:nothing-reached-plugin-servers`, catcher.udp.length + catcher.tcp.length === 0, {
      policy: sandbox.window.webContents.getWebRTCIPHandlingPolicy(),
      udpPackets: catcher.udp.length,
      udpPacketsCarryingData: catcher.udp.filter((packet) => packet.carriesData).length,
      udpFrom: [...new Set(catcher.udp.map((packet) => packet.from))],
      tcpConnections: catcher.tcp,
    });
    report(
      SPIKE,
      `${variant.name}:webrequest-filter-saw`,
      true,
      filterLog.filter((entry) => !entry.url.startsWith('wissel-plugin:')).map((entry) => entry.url)
    );

    sandbox.close();
    catcher.close();
  }
}
