import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey)
export const SUPABASE_URL = supabaseUrl || ''
export const SUPABASE_ANON_KEY = supabaseKey || ''

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseKey || 'placeholder-key'
)

export const STORAGE_BUCKET = 'purple-bee-catalog'

export function getPublicCatalogImageUrl(imagePath?: string | null): string | null {
  if (!imagePath) return null
  if (imagePath.startsWith('http://') || imagePath.startsWith('https://')) {
    return imagePath
  }
  const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(imagePath)
  return data.publicUrl
}
