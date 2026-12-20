export const sshRoot = '/.ultimate-ssh'

export const isSshRoute = (path?: string) => path?.startsWith(`${sshRoot}/`) === true
