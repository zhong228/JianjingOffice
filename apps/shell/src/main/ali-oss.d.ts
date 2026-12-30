declare module 'ali-oss' {
  export interface OSSOptions {
    region?: string
    endpoint?: string
    accessKeyId: string
    accessKeySecret: string
    stsToken?: string
    bucket?: string
    timeout?: number
  }

  export interface MultipartUploadOptions {
    partSize?: number
    parallel?: number
    timeout?: number
  }

  export default class OSS {
    constructor(options: OSSOptions)
    multipartUpload(
      name: string,
      file: Buffer | string,
      options?: MultipartUploadOptions,
    ): Promise<unknown>
    cancel(): void
    isCancel(): boolean
  }
}
