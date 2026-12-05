export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      grl019_auth_state: {
        Row: {
          data_revision: number
          id: number
          updated_at: string
          user_id: string | null
          version: string | null
        }
        ComputedFields: never
        Insert: {
          data_revision?: number
          id?: number
          updated_at?: string
          user_id?: string | null
          version?: string | null
        }
        Update: {
          data_revision?: number
          id?: number
          updated_at?: string
          user_id?: string | null
          version?: string | null
        }
        Relationships: []
      }
      grl019_conciliacoes: {
        Row: {
          request_hash: string | null
          allocations: NonNullable<Json>
          confirmed_at: string
          created_at: string
          id: string
          received_cents: number
          reversed_at: string | null
        }
        ComputedFields: never
        Insert: {
          request_hash?: string | null
          allocations?: NonNullable<Json>
          confirmed_at?: string
          created_at?: string
          id: string
          received_cents: number
          reversed_at?: string | null
        }
        Update: {
          request_hash?: string | null
          allocations?: NonNullable<Json>
          confirmed_at?: string
          created_at?: string
          id?: string
          received_cents?: number
          reversed_at?: string | null
        }
        Relationships: []
      }
      grl019_contratos: {
        Row: {
          company_scope: string | null
          snapshot: Json
          company: string
          contract: string
          currency: string
          import_id: string
          key: string
          negotiated_units: number
          trading: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company_scope?: string | null
          snapshot?: Json
          company?: string
          contract: string
          currency: string
          import_id: string
          key: string
          negotiated_units: number
          trading?: string | null
          updated_at?: string
        }
        Update: {
          company_scope?: string | null
          snapshot?: Json
          company?: string
          contract?: string
          currency?: string
          import_id?: string
          key?: string
          negotiated_units?: number
          trading?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      grl019_imports: {
        Row: {
          contract_keys: Json
          arquivo: string
          expedicoes: number
          id: string
          imported_at: string
          recebimentos: number
          report: string | null
          total_arquivo: number
          validated_revision: number | null
        }
        ComputedFields: never
        Insert: {
          contract_keys?: Json
          arquivo: string
          expedicoes?: number
          id: string
          imported_at?: string
          recebimentos?: number
          report?: string | null
          total_arquivo?: number
          validated_revision?: number | null
        }
        Update: {
          contract_keys?: Json
          arquivo?: string
          expedicoes?: number
          id?: string
          imported_at?: string
          recebimentos?: number
          report?: string | null
          total_arquivo?: number
          validated_revision?: number | null
        }
        Relationships: []
      }
      grl019_login_attempts: {
        Row: {
          attempted_at: string
          id: number
          ip: string
          ok: boolean
        }
        ComputedFields: never
        Insert: {
          attempted_at?: string
          id?: number
          ip: string
          ok: boolean
        }
        Update: {
          attempted_at?: string
          id?: number
          ip?: string
          ok?: boolean
        }
        Relationships: []
      }
      grl019_team_sessions: {
        Row: { session_id: string; version: string }
        Insert: { session_id: string; version: string }
        Update: { session_id?: string; version?: string }
        Relationships: []
      }
      grl019_preferencias: {
        Row: {
          columns: NonNullable<Json>
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          columns?: NonNullable<Json>
          id?: string
          updated_at?: string
        }
        Update: {
          columns?: NonNullable<Json>
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      grl019_confirmar: {
        Args: { p_allocations: Json; p_id: string; p_import_id: string; p_received_cents: number; p_revision: string }
        Returns: Json
      }
      grl019_estornar: { Args: { p_id: string; p_revision: string }; Returns: Json }
      grl019_data_revision: { Args: Record<PropertyKey, never>; Returns: Json }
      grl019_is_team: { Args: Record<PropertyKey, never>; Returns: boolean }
      grl019_registrar_importacao: {
        Args: {
          p_arquivo: string
          p_previous_import_id: string | null
          p_revision: string
          p_expedicoes: number
          p_id: string
          p_recebimentos: number
          p_report: string
          p_total: number
        }
        Returns: Json
      }
      grl019_session_ok: { Args: Record<PropertyKey, never>; Returns: boolean }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
