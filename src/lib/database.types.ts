// Matches supabase/migrations/ (0001 to 0010).
// Once your Supabase project exists, replace this file with the generated version:
//   npx supabase gen types typescript --project-id <your-ref> > src/lib/database.types.ts

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type ConnectionStatus = 'pending' | 'accepted'

/** A ready-made type ('fuel', 'food', 'sleep', 'sight', 'other') or the user's own words. */
export type StopType = string

/** A trip's start or end as sent to create_trip / update_trip. */
export type RoutePointInput = { name: string; lat: number | null; lng: number | null }

/** One stop as sent to create_trip / update_trip. */
export type StopInput = {
  name: string
  type: StopType
  lat?: number | null
  lng?: number | null
  day?: number | null
  notes?: string | null
  photos?: string[]
}

type StopRow = {
  id: number
  trip_id: string
  position: number
  name: string
  type: StopType
  lat: number | null
  lng: number | null
  day_number: number | null
  notes: string | null
  photos: string[]
}

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: { id: string; username: string; display_name: string; avatar_updated_at: string | null; created_at: string }
        Insert: { id: string; username: string; display_name: string; avatar_updated_at?: string | null; created_at?: string }
        Update: { username?: string; display_name?: string; avatar_updated_at?: string | null }
        Relationships: []
      }
      locations: {
        Row: { id: number; name: string; created_at: string }
        Insert: { name: string }
        Update: never
        Relationships: []
      }
      trips: {
        Row: {
          id: string
          user_id: string
          location_id: number
          name: string
          start_date: string | null
          end_date: string | null
          notes: string | null
          is_public: boolean
          created_at: string
          updated_at: string
          posted_at: string | null
          start_name: string | null
          start_lat: number | null
          start_lng: number | null
          end_name: string | null
          end_lat: number | null
          end_lng: number | null
        }
        Insert: {
          user_id?: string
          location_id: number
          name: string
          start_date: string | null
          end_date: string | null
          notes?: string | null
          is_public?: boolean
        }
        Update: {
          location_id?: number
          name?: string
          start_date?: string | null
          end_date?: string | null
          notes?: string | null
          is_public?: boolean
        }
        Relationships: [
          { foreignKeyName: 'trips_location_id_fkey'; columns: ['location_id']; referencedRelation: 'locations'; referencedColumns: ['id'] },
          { foreignKeyName: 'trips_user_id_fkey'; columns: ['user_id']; referencedRelation: 'profiles'; referencedColumns: ['id'] },
        ]
      }
      stop_points: {
        Row: StopRow
        Insert: {
          trip_id: string
          position: number
          name: string
          type: StopType
          lat?: number | null
          lng?: number | null
          day_number?: number | null
          notes?: string | null
          photos?: string[]
        }
        Update: {
          position?: number
          name?: string
          type?: StopType
          lat?: number | null
          lng?: number | null
          day_number?: number | null
          notes?: string | null
          photos?: string[]
        }
        Relationships: [
          { foreignKeyName: 'stop_points_trip_id_fkey'; columns: ['trip_id']; referencedRelation: 'trips'; referencedColumns: ['id'] },
        ]
      }
      trip_shares: {
        Row: { trip_id: string; token: string; created_at: string }
        Insert: { trip_id: string }
        Update: never
        Relationships: [
          { foreignKeyName: 'trip_shares_trip_id_fkey'; columns: ['trip_id']; referencedRelation: 'trips'; referencedColumns: ['id'] },
        ]
      }
      trip_likes: {
        Row: { trip_id: string; user_id: string; created_at: string }
        Insert: { trip_id: string }
        Update: never
        Relationships: [
          { foreignKeyName: 'trip_likes_trip_id_fkey'; columns: ['trip_id']; referencedRelation: 'trips'; referencedColumns: ['id'] },
          { foreignKeyName: 'trip_likes_user_id_fkey'; columns: ['user_id']; referencedRelation: 'profiles'; referencedColumns: ['id'] },
        ]
      }
      trip_comments: {
        Row: { id: number; trip_id: string; user_id: string; body: string; created_at: string }
        Insert: { trip_id: string; body: string }
        Update: never
        Relationships: [
          { foreignKeyName: 'trip_comments_trip_id_fkey'; columns: ['trip_id']; referencedRelation: 'trips'; referencedColumns: ['id'] },
          { foreignKeyName: 'trip_comments_user_id_fkey'; columns: ['user_id']; referencedRelation: 'profiles'; referencedColumns: ['id'] },
        ]
      }
      connections: {
        Row: { id: number; requester_id: string; addressee_id: string; status: ConnectionStatus; created_at: string; responded_at: string | null }
        Insert: { addressee_id: string }
        Update: { status?: ConnectionStatus }
        Relationships: []
      }
      messages: {
        Row: { id: number; sender_id: string; recipient_id: string; body: string; trip_id: string | null; created_at: string; read_at: string | null }
        Insert: { recipient_id: string; body?: string; trip_id?: string | null }
        Update: never
        Relationships: [
          { foreignKeyName: 'messages_trip_id_fkey'; columns: ['trip_id']; referencedRelation: 'trips'; referencedColumns: ['id'] },
        ]
      }
    }
    Views: { [_ in never]: never }
    Functions: {
      create_trip: {
        Args: {
          p_name: string
          p_location: string
          p_start: string | null
          p_end: string | null
          p_notes?: string | null
          p_is_public?: boolean
          p_stops?: StopInput[]
          p_start_point?: RoutePointInput | null
          p_end_point?: RoutePointInput | null
        }
        Returns: string
      }
      update_trip: {
        Args: {
          p_trip_id: string
          p_name: string
          p_location: string
          p_start: string | null
          p_end: string | null
          p_notes?: string | null
          p_is_public?: boolean
          p_stops?: StopInput[]
          p_expected_updated_at?: string | null
          p_start_point?: RoutePointInput | null
          p_end_point?: RoutePointInput | null
        }
        Returns: undefined
      }
      copy_trip: { Args: { p_trip_id: string; p_share_token?: string | null }; Returns: string }
      get_shared_trip: { Args: { p_token: string }; Returns: Json }
      delete_account: { Args: never; Returns: undefined }
      search_public_trips: {
        Args: {
          p_query?: string
          p_sort?: string
          p_from?: string | null
          p_to?: string | null
          p_username?: string | null
          p_limit?: number
          p_offset?: number
          p_connections?: boolean
        }
        Returns: {
          id: string
          name: string
          start_date: string | null
          end_date: string | null
          location_name: string
          user_id: string
          username: string
          display_name: string
          avatar_updated_at: string | null
          posted_at: string
          notes_preview: string | null
          stop_count: number
          like_count: number
          comment_count: number
          liked_by_me: boolean
          cover_photo: string | null
          day_count: number | null
          total_count: number
        }[]
      }
      trip_map_pins: {
        Args: { p_mine?: boolean }
        Returns: { id: string; name: string; location_name: string; username: string; lat: number; lng: number; stop_count: number }[]
      }
      mark_conversation_read: { Args: { p_other: string }; Returns: undefined }
      list_conversations: {
        Args: never
        Returns: {
          other_id: string
          username: string
          display_name: string
          avatar_updated_at: string | null
          last_body: string
          last_has_trip: boolean
          last_from_me: boolean
          last_at: string
          unread_count: number
        }[]
      }
      list_connections: {
        Args: never
        Returns: {
          id: number
          other_id: string
          username: string
          display_name: string
          avatar_updated_at: string | null
          status: ConnectionStatus
          incoming: boolean
          created_at: string
        }[]
      }
    }
    Enums: { [_ in never]: never }
    CompositeTypes: { [_ in never]: never }
  }
}
