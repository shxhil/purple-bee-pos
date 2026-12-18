import { MAX_RAW_IMAGE_BYTES, validateImageFileHeader } from './validation'

export interface CompressedImageResult {
  blob: Blob
  fileName: string
  mimeType: string
  sizeBytes: number
}

/**
 * Compresses product photos client-side into lightweight WebP (~40-120 KB)
 * so Supabase Free Tier's 1 GB Storage bucket can hold thousands of stall photos.
 */
export async function compressCatalogImage(file: File): Promise<CompressedImageResult> {
  if (file.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error('Image is larger than 12 MB. Please choose a smaller photo.')
  }

  const headerSlice = await file.slice(0, 16).arrayBuffer()
  const headerErr = validateImageFileHeader(new Uint8Array(headerSlice), file.type, file.name)
  if (headerErr) {
    throw new Error(headerErr)
  }

  const imageUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('Could not decode the selected image file.'))
      el.src = imageUrl
    })

    const maxDim = 800
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1))
    const width = Math.max(1, Math.round(img.width * scale))
    const height = Math.max(1, Math.round(img.height * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      throw new Error('Canvas image processing is unavailable in this browser.')
    }

    ctx.drawImage(img, 0, 0, width, height)

    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/webp', 0.82)
    )

    if (webpBlob && webpBlob.size > 0) {
      return {
        blob: webpBlob,
        fileName: `${crypto.randomUUID()}.webp`,
        mimeType: 'image/webp',
        sizeBytes: webpBlob.size
      }
    }

    const jpegBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.84)
    )
    if (!jpegBlob || jpegBlob.size === 0) {
      throw new Error('Could not compress image for upload.')
    }

    return {
      blob: jpegBlob,
      fileName: `${crypto.randomUUID()}.jpg`,
      mimeType: 'image/jpeg',
      sizeBytes: jpegBlob.size
    }
  } finally {
    URL.revokeObjectURL(imageUrl)
  }
}
