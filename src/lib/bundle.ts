import yauzl from "yauzl";

export const BUNDLE_LIMITS = {
  maxEntries: 200,
  maxSingleFileBytes: 50 * 1024 * 1024,
  maxTotalUncompressedBytes: 150 * 1024 * 1024,
} as const;

export class BundleError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "BundleError";
  }
}

function assertSafeEntryName(name: string): void {
  if (name.includes("\\") || name.startsWith("/") || name.includes("\0")) {
    throw new BundleError("BUNDLE_INVALID", `非法路径: ${name}`);
  }
  const segments = name.split("/");
  if (segments.some((s) => s === "..")) {
    throw new BundleError("BUNDLE_INVALID", `路径穿越: ${name}`);
  }
}

// 解压安全检查：条目数上限、单文件 ≤50 MB、总解压 ≤150 MB、拒绝路径穿越与符号链接。
export function readBundleZip(buffer: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        reject(new BundleError("BUNDLE_INVALID", "无法解析 bundle.zip"));
        return;
      }

      const files = new Map<string, Buffer>();
      let total = 0;
      let settled = false;

      const fail = (err: BundleError) => {
        if (settled) return;
        settled = true;
        zipfile.close();
        reject(err);
      };

      zipfile.on("error", () => fail(new BundleError("BUNDLE_INVALID", "压缩包读取失败")));
      zipfile.on("end", () => {
        if (settled) return;
        settled = true;
        resolve(files);
      });
      zipfile.on("entry", (entry: yauzl.Entry) => {
        try {
          assertSafeEntryName(entry.fileName);
          const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (unixMode === 0o120000) {
            throw new BundleError("BUNDLE_INVALID", "压缩包包含符号链接");
          }
          if (entry.fileName.endsWith("/")) {
            zipfile.readEntry();
            return;
          }
          if (files.size + 1 > BUNDLE_LIMITS.maxEntries) {
            throw new BundleError("BUNDLE_INVALID", "文件数超过上限");
          }
          if (entry.uncompressedSize > BUNDLE_LIMITS.maxSingleFileBytes) {
            throw new BundleError("FILE_TOO_LARGE", `单文件超过 50 MB: ${entry.fileName}`);
          }
          total += entry.uncompressedSize;
          if (total > BUNDLE_LIMITS.maxTotalUncompressedBytes) {
            throw new BundleError("BUNDLE_INVALID", "解压后总大小超过 150 MB");
          }

          zipfile.openReadStream(entry, (streamErr, stream) => {
            if (streamErr || !stream) {
              fail(new BundleError("BUNDLE_INVALID", "条目读取失败"));
              return;
            }
            const chunks: Buffer[] = [];
            let size = 0;
            stream.on("data", (chunk: Buffer) => {
              size += chunk.length;
              if (size > BUNDLE_LIMITS.maxSingleFileBytes) {
                stream.destroy();
                fail(new BundleError("FILE_TOO_LARGE", `单文件超过 50 MB: ${entry.fileName}`));
                return;
              }
              chunks.push(chunk);
            });
            stream.on("error", () => fail(new BundleError("BUNDLE_INVALID", "条目流异常")));
            stream.on("end", () => {
              if (settled) return;
              files.set(entry.fileName, Buffer.concat(chunks));
              zipfile.readEntry();
            });
          });
        } catch (error) {
          fail(error instanceof BundleError ? error : new BundleError("BUNDLE_INVALID", "条目校验失败"));
        }
      });

      zipfile.readEntry();
    });
  });
}
