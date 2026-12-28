// A port nothing else is on, from the system: test files run side by side (as do the browser tests' parts), and ports
// picked from ranges of their own had begun to overlap, so one test talked to another's server.
import net from 'node:net'

export const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer().on('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })
