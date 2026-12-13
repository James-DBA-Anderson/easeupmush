import concurrently from 'concurrently'

const commands = [
  { name: 'api', command: 'npm run dev:api', prefixColor: 'yellow' },
  { name: 'web', command: 'npm run dev:web', prefixColor: 'green' },
]

const { result } = concurrently(commands, { killOthersOn: ['failure'] })
await result
