export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      attendance_answer_links: {
        Row: {
          created_at: string
          created_by: string | null
          org_id: string
          sheet_id: string
          token: string
          token_hash: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          org_id: string
          sheet_id: string
          token: string
          token_hash: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          org_id?: string
          sheet_id?: string
          token?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_answer_links_sheet_fkey"
            columns: ["sheet_id", "org_id"]
            isOneToOne: true
            referencedRelation: "attendance_sheets"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      attendance_choices: {
        Row: {
          date: string | null
          id: string
          label: string
          org_id: string
          position: number
          sheet_id: string
          time_label: string | null
        }
        Insert: {
          date?: string | null
          id?: string
          label: string
          org_id: string
          position: number
          sheet_id: string
          time_label?: string | null
        }
        Update: {
          date?: string | null
          id?: string
          label?: string
          org_id?: string
          position?: number
          sheet_id?: string
          time_label?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attendance_choices_sheet_fkey"
            columns: ["sheet_id", "org_id"]
            isOneToOne: false
            referencedRelation: "attendance_sheets"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      attendance_responses: {
        Row: {
          answers: number[]
          comment: string | null
          id: string
          name: string
          name_key: string
          org_id: string
          player_id: string | null
          position: number
          sheet_id: string
          source_member_id: string
        }
        Insert: {
          answers: number[]
          comment?: string | null
          id?: string
          name: string
          name_key: string
          org_id: string
          player_id?: string | null
          position: number
          sheet_id: string
          source_member_id: string
        }
        Update: {
          answers?: number[]
          comment?: string | null
          id?: string
          name?: string
          name_key?: string
          org_id?: string
          player_id?: string | null
          position?: number
          sheet_id?: string
          source_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_responses_player_id_fkey"
            columns: ["player_id", "org_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "attendance_responses_sheet_fkey"
            columns: ["sheet_id", "org_id"]
            isOneToOne: false
            referencedRelation: "attendance_sheets"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      attendance_sheets: {
        Row: {
          created_at: string
          fetched_at: string
          id: string
          org_id: string
          source: string
          source_hash: string | null
          source_updated_at: string | null
          title: string
          updated_by: string | null
        }
        Insert: {
          created_at?: string
          fetched_at?: string
          id?: string
          org_id: string
          source?: string
          source_hash?: string | null
          source_updated_at?: string | null
          title?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          fetched_at?: string
          id?: string
          org_id?: string
          source?: string
          source_hash?: string | null
          source_updated_at?: string | null
          title?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attendance_sheets_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_type: string
          created_at: string
          id: string
          new_data: Json | null
          old_data: Json | null
          operation_id: string
          org_id: string
          record_id: string
          restore_of: Json | null
          seq: number
          table_name: string
          user_id: string | null
        }
        Insert: {
          action: string
          actor_type?: string
          created_at?: string
          id?: string
          new_data?: Json | null
          old_data?: Json | null
          operation_id: string
          org_id: string
          record_id: string
          restore_of?: Json | null
          seq?: never
          table_name: string
          user_id?: string | null
        }
        Update: {
          action?: string
          actor_type?: string
          created_at?: string
          id?: string
          new_data?: Json | null
          old_data?: Json | null
          operation_id?: string
          org_id?: string
          record_id?: string
          restore_of?: Json | null
          seq?: never
          table_name?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      grade_options: {
        Row: {
          id: string
          label: string
          org_id: string | null
          sort_order: number
          template_id: string
        }
        Insert: {
          id?: string
          label: string
          org_id?: string | null
          sort_order?: number
          template_id: string
        }
        Update: {
          id?: string
          label?: string
          org_id?: string | null
          sort_order?: number
          template_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "grade_options_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "grade_options_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "grade_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      grade_templates: {
        Row: {
          id: string
          name: string
          org_id: string | null
        }
        Insert: {
          id?: string
          name: string
          org_id?: string | null
        }
        Update: {
          id?: string
          name?: string
          org_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "grade_templates_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      invitations: {
        Row: {
          accepted_at: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string | null
          org_id: string
          role: string
          token: string
        }
        Insert: {
          accepted_at?: string | null
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          org_id: string
          role?: string
          token?: string
        }
        Update: {
          accepted_at?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          org_id?: string
          role?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "invitations_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      match_drafts: {
        Row: {
          date: string
          org_id: string
          state: Json
          updated_at: string
          updated_by: string | null
          version: number
        }
        Insert: {
          date: string
          org_id: string
          state: Json
          updated_at?: string
          updated_by?: string | null
          version: number
        }
        Update: {
          date?: string
          org_id?: string
          state?: Json
          updated_at?: string
          updated_by?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "match_drafts_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: true
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      match_rests: {
        Row: {
          date: string
          id: string
          match_no: number
          org_id: string
          player_id: string
          updated_by: string | null
        }
        Insert: {
          date: string
          id?: string
          match_no: number
          org_id: string
          player_id: string
          updated_by?: string | null
        }
        Update: {
          date?: string
          id?: string
          match_no?: number
          org_id?: string
          player_id?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "match_rests_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "match_rests_player_id_fkey"
            columns: ["player_id", "org_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      matches: {
        Row: {
          card_diff: number | null
          date: string
          id: string
          is_locked: boolean
          match_no: number
          note: string
          org_id: string
          player1_id: string
          player1_rank: string
          player2_id: string
          player2_rank: string
          team_match_id: string | null
          updated_by: string | null
          winner_id: string | null
        }
        Insert: {
          card_diff?: number | null
          date: string
          id?: string
          is_locked?: boolean
          match_no: number
          note?: string
          org_id: string
          player1_id: string
          player1_rank?: string
          player2_id: string
          player2_rank?: string
          team_match_id?: string | null
          updated_by?: string | null
          winner_id?: string | null
        }
        Update: {
          card_diff?: number | null
          date?: string
          id?: string
          is_locked?: boolean
          match_no?: number
          note?: string
          org_id?: string
          player1_id?: string
          player1_rank?: string
          player2_id?: string
          player2_rank?: string
          team_match_id?: string | null
          updated_by?: string | null
          winner_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "matches_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "matches_player1_id_fkey"
            columns: ["player1_id", "org_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "matches_player2_id_fkey"
            columns: ["player2_id", "org_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id", "org_id"]
          },
          {
            foreignKeyName: "matches_team_match_fkey"
            columns: ["team_match_id", "org_id", "date"]
            isOneToOne: false
            referencedRelation: "team_matches"
            referencedColumns: ["id", "org_id", "date"]
          },
          {
            foreignKeyName: "matches_winner_id_fkey"
            columns: ["winner_id", "org_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      mcp_call_counts: {
        Row: {
          day: string
          day_count: number
          minute_count: number
          minute_start: string
          user_id: string
        }
        Insert: {
          day: string
          day_count: number
          minute_count: number
          minute_start: string
          user_id: string
        }
        Update: {
          day?: string
          day_count?: number
          minute_count?: number
          minute_start?: string
          user_id?: string
        }
        Relationships: []
      }
      mcp_write_permissions: {
        Row: {
          client_id: string
          consent_granted_at: string
          created_at: string
          user_id: string
        }
        Insert: {
          client_id: string
          consent_granted_at: string
          created_at?: string
          user_id: string
        }
        Update: {
          client_id?: string
          consent_granted_at?: string
          created_at?: string
          user_id?: string
        }
        Relationships: []
      }
      memberships: {
        Row: {
          created_at: string
          id: string
          org_id: string
          player_id: string | null
          role: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          org_id: string
          player_id?: string | null
          role?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          org_id?: string
          player_id?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memberships_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "memberships_player_fkey"
            columns: ["player_id", "org_id"]
            isOneToOne: false
            referencedRelation: "players"
            referencedColumns: ["id", "org_id"]
          },
        ]
      }
      organizations: {
        Row: {
          grade_template_id: string | null
          id: string
          name: string
          sort_order: Json
        }
        Insert: {
          grade_template_id?: string | null
          id?: string
          name: string
          sort_order?: Json
        }
        Update: {
          grade_template_id?: string | null
          id?: string
          name?: string
          sort_order?: Json
        }
        Relationships: [
          {
            foreignKeyName: "organizations_grade_template_id_fkey"
            columns: ["grade_template_id"]
            isOneToOne: false
            referencedRelation: "grade_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      players: {
        Row: {
          deleted_at: string | null
          grade_option_id: string | null
          guest_org_name: string | null
          id: string
          is_active: boolean
          is_guest: boolean
          name: string
          name_kana: string
          org_id: string
          rank: string
          updated_by: string | null
        }
        Insert: {
          deleted_at?: string | null
          grade_option_id?: string | null
          guest_org_name?: string | null
          id?: string
          is_active?: boolean
          is_guest?: boolean
          name: string
          name_kana?: string
          org_id: string
          rank?: string
          updated_by?: string | null
        }
        Update: {
          deleted_at?: string | null
          grade_option_id?: string | null
          guest_org_name?: string | null
          id?: string
          is_active?: boolean
          is_guest?: boolean
          name?: string
          name_kana?: string
          org_id?: string
          rank?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "players_grade_option_id_fkey"
            columns: ["grade_option_id"]
            isOneToOne: false
            referencedRelation: "grade_options"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "players_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      team_matches: {
        Row: {
          created_at: string
          date: string
          id: string
          org_id: string
          team1_name: string
          team2_name: string
          updated_by: string | null
        }
        Insert: {
          created_at?: string
          date: string
          id?: string
          org_id: string
          team1_name: string
          team2_name: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          date?: string
          id?: string
          org_id?: string
          team1_name?: string
          team2_name?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "team_matches_org_id_fkey"
            columns: ["org_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          created_at: string
          id: string
        }
        Insert: {
          created_at?: string
          id: string
        }
        Update: {
          created_at?: string
          id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      apply_attendance_snapshot: {
        Args: {
          p_choices: Json
          p_org_id: string
          p_responses: Json
          p_sheet_id: string
          p_source_updated_at: string | null
          p_title: string
        }
        Returns: undefined
      }
      change_member_role: {
        Args: {
          p_actor_id: string
          p_org_id: string
          p_player_id?: string | null
          p_role: string
          p_set_player?: boolean
          p_user_id: string
        }
        Returns: undefined
      }
      commit_match_draft: {
        Args: {
          p_date: string
          p_expected_version: number
          p_next_state: Json
          p_org_id: string
          p_pairs: Json
          p_rest_player_id: string | null
          p_teams: Json
        }
        Returns: Json
      }
      create_team_match: {
        Args: {
          p_date: string
          p_match_ids: string[]
          p_org_id: string
          p_team1_name: string
          p_team2_name: string
        }
        Returns: Json
      }
      current_user_role_in: { Args: { target: string }; Returns: string }
      is_org_member: { Args: { target: string }; Returns: boolean }
      keepalive: { Args: never; Returns: string }
      list_audit_operations: {
        Args: {
          p_before_seq?: number
          p_change_limit?: number
          p_from?: string
          p_limit?: number
          p_org_id: string
          p_table?: string
          p_to?: string
          p_user_id?: string
        }
        Returns: {
          actor_type: string
          change_count: number
          changes: Json
          first_seq: number
          last_seq: number
          operation_id: string
          restore_of: Json | null
          started_at: string
          tables: string[]
          user_id: string | null
        }[]
      }
      list_mcp_write_permissions: { Args: never; Returns: string[] }
      list_member_player_names: {
        Args: { p_org_id: string }
        Returns: {
          player_name: string | null
          user_id: string
        }[]
      }
      mcp_check_write: { Args: { p_org_id: string }; Returns: Json }
      mcp_create_player: {
        Args: {
          p_allow_same_name?: boolean
          p_org_id: string
          p_player: Json
        }
        Returns: Json
      }
      mcp_record_match_results: {
        Args: { p_org_id: string; p_results: Json }
        Returns: Json
      }
      mcp_save_match_draft: {
        Args: {
          p_expected_version: number
          p_org_id: string
          p_pairs: Json
          p_participant_ids: string[]
          p_preferences?: Json
          p_replace_version?: number | null
          p_rest_locked?: boolean
          p_rest_player_id?: string | null
        }
        Returns: Json
      }
      mcp_update_player: {
        Args: { p_changes: Json; p_org_id: string; p_player_id: string }
        Returns: Json
      }
      save_app_attendance_choices: {
        Args: {
          p_choices: Json
          p_expected?: Json
          p_org_id: string
          p_sheet_id: string
          p_title: string
        }
        Returns: undefined
      }
      save_attendance_response: {
        Args: {
          p_answers: Json
          p_comment: string | null
          p_max_respondents: number
          p_name: string
          p_name_key: string
          p_org_id: string
          p_player_id: string | null
          p_response_id: string | null
          p_sheet_id: string
        }
        Returns: string
      }
      register_mcp_call: { Args: never; Returns: Json }
      restore_audit_changes: {
        Args: {
          p_dry_run?: boolean
          p_expected_max_seq?: number
          p_force?: boolean
          p_mode: string
          p_operation_id?: string
          p_operation_user_id?: string | null
          p_org_id: string
          p_since?: string
        }
        Returns: Json
      }
      save_match_draft: {
        Args: {
          p_date: string
          p_expected_version: number
          p_org_id: string
          p_state: Json
        }
        Returns: Json
      }
      save_match_pairings: {
        Args: {
          p_changes: Json
          p_date: string
          p_expected: Json
          p_match_no: number
          p_org_id: string
        }
        Returns: Json
      }
      save_match_results: {
        Args: { p_changes: Json; p_org_id: string }
        Returns: Json
      }
      set_mcp_write_permission: {
        Args: { p_allowed: boolean; p_client_id: string }
        Returns: undefined
      }
      update_team_match: {
        Args: {
          p_match_ids?: string[] | null
          p_org_id: string
          p_team1_name?: string | null
          p_team2_name?: string | null
          p_team_match_id: string
        }
        Returns: Json
      }
      update_team_match_if_unchanged: {
        Args: {
          p_expected_match_ids: string[]
          p_expected_team1_name: string
          p_expected_team2_name: string
          p_match_ids?: string[] | null
          p_org_id: string
          p_team1_name?: string | null
          p_team2_name?: string | null
          p_team_match_id: string
        }
        Returns: Json
      }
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const

