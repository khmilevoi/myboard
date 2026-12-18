// Ships the hardware gateway to the Pi that owns the Bluetooth adapter. rpi cannot deploy it (a
// host-network service publishes no port, and every rpi project needs an ingress), so production
// releases run this after `rpi deploy`: `pnpm run deploy` does both.
//
//   pnpm run deploy:gateway                 # ship origin/main if the gateway changed since the last ship
//   pnpm run deploy:gateway --force         # ship even if nothing changed
//   pnpm run deploy:gateway --ref <ref>     # ship another ref (the gateway serves production: be sure)
//
// The host is `pihost.local` (an ~/.ssh/config alias) unless HARDWARE_GATEWAY_HOST says otherwise.
// The new source is built next to the running one and swapped in only after the image builds, so a
// failed build leaves the running gateway untouched. The `.env` and the state volume (the gateway's
// token and reading buffer) are carried over; a first install is manual, see
// packages/hardware-gateway/README.md, "Deploying on the Pi".
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** Everything the gateway image's Dockerfile copies, and the compose project that builds it. */
export const GATEWAY_ARCHIVE_PATHS = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'patches',
  'packages/shared',
  'packages/modules/health/domain',
  'packages/hardware-gateway',
  'deploy/hardware-gateway',
] as const

export const GATEWAY_BASE_DIR = '~/myboard-hardware-gateway'
export const GATEWAY_CONTAINER = 'myboard-hardware-gateway-hardware-gateway-1'
const COMPOSE_FILE = 'deploy/hardware-gateway/compose.yml'

/** Unpacks the archive arriving on stdin into a fresh `src.new`. */
export const remoteUnpackCommand = (): string =>
  `rm -rf ${GATEWAY_BASE_DIR}/src.new && mkdir -p ${GATEWAY_BASE_DIR}/src.new && tar -x -C ${GATEWAY_BASE_DIR}/src.new`

/** Runs on the Pi through `bash -s`: build `src.new`, swap it in, recreate the container, check it. */
export const remoteInstallScript = (revision: string): string => {
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error(`not a full commit id: ${revision}`)
  return `set -euo pipefail
cd ${GATEWAY_BASE_DIR}
env_file=src/${COMPOSE_FILE.replace('compose.yml', '.env')}
if [ ! -f "$env_file" ]; then
  echo "no $env_file on the Pi: install the gateway by hand first (README, Deploying on the Pi)" >&2
  exit 1
fi
cp -p "$env_file" src.new/deploy/hardware-gateway/.env
printf '%s\\n' ${revision} > src.new/REVISION
echo "building the gateway image for ${revision.slice(0, 8)}..."
docker compose -f src.new/${COMPOSE_FILE} build
rm -rf src.old
mv src src.old
mv src.new src
docker compose -f src/${COMPOSE_FILE} up -d
sleep 20
state=$(docker inspect -f '{{.State.Status}} restarts={{.RestartCount}}' ${GATEWAY_CONTAINER})
echo "container: $state"
docker logs --since 25s ${GATEWAY_CONTAINER} 2>&1 | tail -n 20
case "$state" in
  "running restarts=0") echo "gateway ${revision.slice(0, 8)} is running" ;;
  *) echo "the gateway is not running cleanly; the previous source is in src.old" >&2; exit 1 ;;
esac
`
}

const run = (cmd: string, args: string[]): string => {
  const result = spawnSync(cmd, args, { encoding: 'utf8' })
  if (result.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed: ${result.stderr || result.stdout}`)
  }
  return result.stdout.trim()
}

const pipeArchive = (host: string, revision: string): Promise<void> =>
  new Promise((done, fail) => {
    const archive = spawn('git', ['archive', revision, ...GATEWAY_ARCHIVE_PATHS], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const ssh = spawn('ssh', [host, remoteUnpackCommand()], {
      stdio: ['pipe', 'inherit', 'inherit'],
    })
    archive.stdout.pipe(ssh.stdin)
    let archiveCode: number | null = null
    archive.on('close', (code) => {
      archiveCode = code
    })
    ssh.on('close', (code) => {
      if (archiveCode === 0 && code === 0) done()
      else fail(new Error(`shipping the source failed (git archive ${archiveCode}, ssh ${code})`))
    })
  })

const runRemote = (host: string, script: string): Promise<void> =>
  new Promise((done, fail) => {
    const ssh = spawn('ssh', [host, 'bash -s'], { stdio: ['pipe', 'inherit', 'inherit'] })
    ssh.stdin.end(script)
    ssh.on('close', (code) =>
      code === 0 ? done() : fail(new Error(`the install on the Pi failed (ssh ${code})`)),
    )
  })

const main = async (): Promise<void> => {
  const args = process.argv.slice(2)
  const refIndex = args.indexOf('--ref')
  const ref = refIndex === -1 ? 'origin/main' : args[refIndex + 1]
  if (ref === undefined) throw new Error('--ref needs a value')
  const force = args.includes('--force')
  const host = process.env.HARDWARE_GATEWAY_HOST ?? 'pihost.local'

  run('git', ['fetch', '--quiet', 'origin'])
  const revision = run('git', ['rev-parse', '--verify', `${ref}^{commit}`])

  const shipped = spawnSync('ssh', [host, `cat ${GATEWAY_BASE_DIR}/src/REVISION 2>/dev/null`], {
    encoding: 'utf8',
  }).stdout.trim()
  if (!force && shipped !== '') {
    const unchanged =
      spawnSync('git', ['diff', '--quiet', shipped, revision, '--', ...GATEWAY_ARCHIVE_PATHS])
        .status === 0
    if (unchanged) {
      console.log(
        `gateway unchanged since ${shipped.slice(0, 8)}; nothing to ship (--force ships anyway)`,
      )
      return
    }
  }

  console.log(`shipping the gateway at ${revision.slice(0, 8)} (${ref}) to ${host}`)
  await pipeArchive(host, revision)
  await runRemote(host, remoteInstallScript(revision))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
