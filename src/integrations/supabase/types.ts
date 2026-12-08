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
          allocations: NonNullable<Json>
          confirmed_at: string
          created_at: string
          id: string
          received_cents: number
          request_hash: string | null
          reversed_at: string | null
        }
        ComputedFields: never
        Insert: {
          allocations?: NonNullable<Json>
          confirmed_at?: string
          created_at?: string
          id: string
          received_cents: number
          request_hash?: string | null
          reversed_at?: string | null
        }
        Update: {
          allocations?: NonNullable<Json>
          confirmed_at?: string
          created_at?: string
          id?: string
          received_cents?: number
          request_hash?: string | null
          reversed_at?: string | null
        }
        Relationships: []
      }
      grl019_contratos: {
        Row: {
          company: string
          company_scope: string | null
          contract: string
          currency: string
          import_id: string
          key: string
          negotiated_units: number
          source_import_id: string | null
          source_row: Json | null
          source_current: boolean
          snapshot: Json | null
          trading: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          company?: string
          company_scope?: string | null
          contract: string
          currency: string
          import_id: string
          key: string
          negotiated_units: number
          source_import_id?: string | null
          source_row?: Json | null
          source_current?: boolean
          snapshot?: Json | null
          trading?: string | null
          updated_at?: string
        }
        Update: {
          company?: string
          company_scope?: string | null
          contract?: string
          currency?: string
          import_id?: string
          key?: string
          negotiated_units?: number
          source_import_id?: string | null
          source_row?: Json | null
          source_current?: boolean
          snapshot?: Json | null
          trading?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      grl019_ofx_validacoes_comerciais: {
        Row: {
          entry_id: string
          company_scope: string
          payer_cnpj: string
          contractor_cnpj: string
          clifor: string
          trading_ref: string
          origin: string
          validated_at: string
          review: boolean
        }
        Insert: Omit<Database["public"]["Tables"]["grl019_ofx_validacoes_comerciais"]["Row"], "validated_at" | "review"> & {
          validated_at?: string
          review?: boolean
        }
        Update: Partial<Database["public"]["Tables"]["grl019_ofx_validacoes_comerciais"]["Row"]>
        Relationships: [
          {
            foreignKeyName: "grl019_validacoes_lancamento_fk"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "grl019_ofx_lancamentos"
            referencedColumns: ["id"]
          },
        ]
      }
      grl019_vinculos_comerciais: {
        Row: {
          contract_key: string
          company_scope: string
          shipment: string
          trading_ref: string
          clifor: string
          cnpj: string
          legal_name: string
          source_import_id: string
          verified: boolean
        }
        Insert: Database["public"]["Tables"]["grl019_vinculos_comerciais"]["Row"]
        Update: Partial<Database["public"]["Tables"]["grl019_vinculos_comerciais"]["Row"]>
        Relationships: [
          {
            foreignKeyName: "grl019_vinculos_comerciais_contract_key_grl019_contratos_key_fk"
            columns: ["contract_key"]
            isOneToOne: false
            referencedRelation: "grl019_contratos"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "grl019_vinculos_comerciais_source_import_id_grl019_imports_id_fk"
            columns: ["source_import_id"]
            isOneToOne: false
            referencedRelation: "grl019_imports"
            referencedColumns: ["id"]
          },
        ]
      }
      grl019_imports: {
        Row: {
          arquivo: string
          contract_keys: Json | null
          expedicoes: number
          id: string
          imported_at: string
          recebimentos: number
          report_columns: Json | null
          report: string | null
          total_arquivo: number
          validated_revision: number | null
        }
        ComputedFields: never
        Insert: {
          arquivo: string
          contract_keys?: Json | null
          expedicoes?: number
          id: string
          imported_at?: string
          recebimentos?: number
          report_columns?: Json | null
          report?: string | null
          total_arquivo?: number
          validated_revision?: number | null
        }
        Update: {
          arquivo?: string
          contract_keys?: Json | null
          expedicoes?: number
          id?: string
          imported_at?: string
          recebimentos?: number
          report_columns?: Json | null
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
      grl019_ofx_contas: {
        Row: {
          account: string
          bank: string
          company: string
          company_scope: string
          created_at: string
          id: string
        }
        Insert: {
          account: string
          bank: string
          company: string
          company_scope: string
          created_at?: string
          id?: string
        }
        Update: {
          account?: string
          bank?: string
          company?: string
          company_scope?: string
          created_at?: string
          id?: string
        }
        Relationships: []
      }
      grl019_ofx_vinculos: {
        Row: { reconciliation_id: string; entry_id: string; origin: string; bank_snapshot: Json; linked_at: string }
        Insert: { reconciliation_id: string; entry_id: string; origin: string; bank_snapshot: Json; linked_at?: string }
        Update: { reconciliation_id?: string; entry_id?: string; origin?: string; bank_snapshot?: Json; linked_at?: string }
        Relationships: [
          {
            foreignKeyName: "grl019_ofx_vinculos_reconciliation_id_grl019_conciliacoes_id_fk"
            columns: ["reconciliation_id"]
            isOneToOne: true
            referencedRelation: "grl019_conciliacoes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grl019_ofx_vinculos_entry_id_grl019_ofx_lancamentos_id_fk"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "grl019_ofx_lancamentos"
            referencedColumns: ["id"]
          },
        ]
      }
      grl019_ofx_importacoes: {
        Row: {
          account_id: string
          end_on: string
          entry_count: number
          fingerprint: string
          id: string
          imported_at: string
          start_on: string
        }
        Insert: {
          account_id: string
          end_on: string
          entry_count: number
          fingerprint: string
          id?: string
          imported_at?: string
          start_on: string
        }
        Update: {
          account_id?: string
          end_on?: string
          entry_count?: number
          fingerprint?: string
          id?: string
          imported_at?: string
          start_on?: string
        }
        Relationships: [
          {
            foreignKeyName: "grl019_ofx_importacoes_account_id_grl019_ofx_contas_id_fk"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "grl019_ofx_contas"
            referencedColumns: ["id"]
          },
        ]
      }
      grl019_ofx_lancamentos: {
        Row: {
          account_id: string
          cents: number
          classified_at: string | null
          fingerprint: string
          fitid: string
          id: string
          import_id: string
          memo: string
          non_grain: boolean
          posted_on: string
          reference: string | null
          review: string | null
          type: string
        }
        Insert: {
          account_id: string
          cents: number
          classified_at?: string | null
          fingerprint: string
          fitid: string
          id?: string
          import_id: string
          memo: string
          non_grain?: boolean
          posted_on: string
          reference?: string | null
          review?: string | null
          type: string
        }
        Update: {
          account_id?: string
          cents?: number
          classified_at?: string | null
          fingerprint?: string
          fitid?: string
          id?: string
          import_id?: string
          memo?: string
          non_grain?: boolean
          posted_on?: string
          reference?: string | null
          review?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "grl019_ofx_lancamentos_account_id_grl019_ofx_contas_id_fk"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "grl019_ofx_contas"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grl019_ofx_lancamentos_import_id_grl019_ofx_importacoes_id_fk"
            columns: ["import_id"]
            isOneToOne: false
            referencedRelation: "grl019_ofx_importacoes"
            referencedColumns: ["id"]
          },
        ]
      }
      grl019_pendencias: {
        Row: {
          company_code: string
          company_name: string
          contract_number: string
          key: string
          reason: string
          source_import_id: string
          source_position: number
          source_row: Json | null
        }
        Insert: {
          company_code: string
          company_name: string
          contract_number: string
          key: string
          reason: string
          source_import_id: string
          source_position: number
          source_row?: Json | null
        }
        Update: {
          company_code?: string
          company_name?: string
          contract_number?: string
          key?: string
          reason?: string
          source_import_id?: string
          source_position?: number
          source_row?: Json | null
        }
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
      grl019_team_sessions: {
        Row: {
          session_id: string
          version: string
        }
        ComputedFields: never
        Insert: {
          session_id: string
          version: string
        }
        Update: {
          session_id?: string
          version?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      grl019_begin_team_login: {
        Args: { p_ip: string; p_version: string }
        Returns: number
      }
      grl019_confirmar:
        | {
            Args: {
              p_allocations: Json
              p_id: string
              p_received_cents: number
            }
            Returns: string
          }
        | {
            Args: {
              p_allocations: Json
              p_id: string
              p_import_id: string
              p_received_cents: number
              p_revision: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_allocations: Json
              p_id: string
              p_import_id: string
              p_received_cents: number
              p_bank_entry?: string
              p_distinct_receipt?: boolean
              p_received_on: string
              p_revision: string
            }
            Returns: Json
          }
      grl019_catalog_page: { Args: { p_after: string }; Returns: Json }
      grl019_data_revision: { Args: Record<PropertyKey, never>; Returns: Json }
      grl019_estornar:
        | { Args: { p_id: string }; Returns: string }
        | { Args: { p_id: string; p_revision: string }; Returns: Json }
      grl019_finish_team_login: {
        Args: {
          p_attempt: number
          p_session: string
          p_user: string
          p_version: string
        }
        Returns: undefined
      }
      grl019_is_team: { Args: Record<PropertyKey, never>; Returns: boolean }
      grl019_ofx_context: { Args: { p_accounts: Json }; Returns: Json }
      grl019_ofx_import: { Args: { p_statements: Json }; Returns: Json }
      grl019_ofx_link_manual: { Args: { p_entry_id: string; p_payment_id: string; p_revision: string }; Returns: Json }
      grl019_ofx_export_state: { Args: { p_revision: string; p_entry_ids: string[] }; Returns: Json }
      grl019_ofx_list: { Args: { p_filter: Json }; Returns: Json }
      grl019_ofx_payer: { Args: { p_entry_id: string; p_revision: string; p_document?: string }; Returns: Json }
      grl019_ofx_validate_payer: {
        Args: {
          p_entry_id: string
          p_revision: string
          p_document: string | null
          p_contractor: string
          p_clifor: string
          p_trading: string
          p_reviewed: boolean
        }
        Returns: string
      }
      grl019_ofx_classify: { Args: { p_id: string; p_non_grain: boolean }; Returns: undefined }
      grl019_registrar_importacao:
        | {
            Args: {
              p_arquivo: string
              p_contratos: Json
              p_expedicoes: number
              p_id: string
              p_recebimentos: number
              p_report: string
              p_total: number
            }
            Returns: string
          }
        | {
            Args: {
              p_arquivo: string
              p_expedicoes: number
              p_id: string
              p_previous_import_id: string
              p_recebimentos: number
              p_report: string
              p_revision: string
              p_total: number
            }
            Returns: Json
          }
      grl019_rotate_team_sessions: {
        Args: { p_version: string }
        Returns: undefined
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
