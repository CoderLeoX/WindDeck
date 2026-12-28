/** A renderer-local lease around the native Windows binding. The native lock remains
 * the authority across processes. In serialport 11, isOpen becomes false before
 * native close completes, so never release a lease based on that flag. */
const ports = new Map<string, 'open' | 'closing' | 'uncertain'>()
const closing = new WeakMap<object, Promise<void>>()

export function normalizeWindowsPort (path: string): string {
    return path.replace(/^\\\\\.\\/, '').toUpperCase()
}

export function pendingWindowsClose (port: object | undefined): Promise<void> | undefined {
    return port && closing.get(port)
}

export function guardWindowsBinding<T extends { open (options: any): Promise<any> }> (binding: T): T {
    return new Proxy(binding, {
        get (target, property) {
            if (property !== 'open') {
                const value = Reflect.get(target, property, target)
                return typeof value === 'function' ? value.bind(target) : value
            }
            return async options => {
                const key = normalizeWindowsPort(options.path)
                const state = ports.get(key)
                if (state === 'uncertain') {
                    throw new Error(`${key}: Native serial close failed. Restart the application before reconnecting.`)
                }
                if (state) {
                    throw new Error(`${key}: Serial port is already open or closing.`)
                }
                ports.set(key, 'open')
                let port
                try {
                    // bindings-cpp adds the Win32 device prefix itself. Pass a bare
                    // canonical COM name, but leave any other device path untouched.
                    port = await target.open(/^COM[0-9]+$/.test(key) ? { ...options, path: key } : options)
                } catch (error) {
                    ports.delete(key)
                    throw error
                }
                let pendingUpdate: Promise<unknown> | undefined
                const pendingIO = new Set<Promise<unknown>>()
                const proxy = new Proxy(port, {
                    get (nativePort, member) {
                        if (member === 'isOpen') {
                            // A failed driver close can leave a native object reporting open.
                            // Never let SerialPortStream restart reads on a revoked lease.
                            return ports.get(key) === 'open' && !closing.has(proxy) && nativePort.isOpen
                        }
                        if ((member === 'read' || member === 'write' || member === 'drain') && typeof nativePort[member] === 'function') {
                            return (...args: any[]) => {
                                if (ports.get(key) !== 'open' || closing.has(proxy)) {
                                    return Promise.reject(Object.assign(new Error(`${key}: Serial port is closing.`), { canceled: true }))
                                }
                                const operation = Promise.resolve(nativePort[member](...args))
                                pendingIO.add(operation)
                                const clear = () => pendingIO.delete(operation)
                                void operation.then(clear, clear)
                                return operation
                            }
                        }
                        if (member === 'update') {
                            return (options: unknown) => {
                                if (ports.get(key) !== 'open' || closing.has(proxy) || pendingUpdate) {
                                    return Promise.reject(new Error(`${key}: Serial port is closing or changing baud rate.`))
                                }
                                const operation = Promise.resolve().then(() => nativePort.update(options))
                                pendingUpdate = operation
                                const clear = () => {
                                    if (pendingUpdate === operation) {
                                        pendingUpdate = undefined
                                    }
                                }
                                void operation.then(clear, clear)
                                return operation
                            }
                        }
                        if (member !== 'close') {
                            const value = Reflect.get(nativePort, member, nativePort)
                            return typeof value === 'function' ? value.bind(nativePort) : value
                        }
                        return () => {
                            const previous = closing.get(proxy)
                            if (previous) {
                                return previous
                            }
                            ports.set(key, 'closing')
                            // Retain a rejected close promise: bindings-cpp clears fd before
                            // asyncClose, so repeating close on this instance is not safe.
                            // SerialPortStream can auto-close on a read/write disconnect while
                            // SetCommState is still outstanding. Wait for that operation here,
                            // not only in the higher-level SerialSession.destroy().
                            const readyToClose = pendingUpdate ? pendingUpdate.catch(() => undefined) : Promise.resolve()
                            const promise = readyToClose.then(() => nativePort.close()).then(async () => {
                                // Close cancels native I/O; Windows may report its callback
                                // before the old read/write completion callbacks. Keep the
                                // lease until those settle, so a new stream cannot overtake old RX.
                                await Promise.allSettled([...pendingIO])
                                ports.delete(key)
                            }, error => {
                                ports.set(key, 'uncertain')
                                throw error
                            })
                            closing.set(proxy, promise)
                            return promise
                        }
                    },
                })
                return proxy
            }
        },
    })
}
