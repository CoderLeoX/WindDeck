/** A UI deadline is not native cancellation. The owning operation stays tracked and
 * its late completion still closes the handle; callers must not release leases. */
export async function waitForSerialOperation<T> (operation: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            operation,
            new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error(message)), timeoutMs)
            }),
        ])
    } finally {
        clearTimeout(timer)
    }
}
