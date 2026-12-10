
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "bookings": {
                  Row: {
                    "attendance": Database["public"]['Enums']["attendance"] | null,"cal_uid": string,"created_at": string,"end_at": string,"ical_uid": string | null,"id": string,"inquiry_id": string,"meeting_url": string | null,"start_at": string,"status": Database["public"]['Enums']["booking_status"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attendance"?: Database["public"]['Enums']["attendance"] | null,"cal_uid": string,"created_at"?: string,"end_at": string,"ical_uid"?: string | null,"id"?: string,"inquiry_id": string,"meeting_url"?: string | null,"start_at": string,"status"?: Database["public"]['Enums']["booking_status"],"updated_at"?: string
                  }
                  Update: {
                    "attendance"?: Database["public"]['Enums']["attendance"] | null,"cal_uid"?: string,"created_at"?: string,"end_at"?: string,"ical_uid"?: string | null,"id"?: string,"inquiry_id"?: string,"meeting_url"?: string | null,"start_at"?: string,"status"?: Database["public"]['Enums']["booking_status"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "bookings_inquiry_id_fkey"
      columns: ["inquiry_id"]
isOneToOne: false
      referencedRelation: "inquiries"
      referencedColumns: ["id"]
    }
                  ]
                },"inquiries": {
                  Row: {
                    "alternative": Database["public"]['Enums']["alternative_kind"] | null,"analysis": Json | null,"answers": NonNullable<Json>,"consent_at": string | null,"created_at": string,"decided_at": string | null,"decided_by": Database["public"]['Enums']["decision_author"] | null,"id": string,"is_active": boolean,"prospect_id": string,"reason": string | null,"reason_code": Database["public"]['Enums']["reason_code"] | null,"received_at": string,"source": Database["public"]['Enums']["inquiry_source"],"status": Database["public"]['Enums']["inquiry_status"],"summary": string | null,"updated_at": string,"verdict_sent_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "alternative"?: Database["public"]['Enums']["alternative_kind"] | null,"analysis"?: Json | null,"answers"?: NonNullable<Json>,"consent_at"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: Database["public"]['Enums']["decision_author"] | null,"id"?: string,"is_active"?: boolean,"prospect_id": string,"reason"?: string | null,"reason_code"?: Database["public"]['Enums']["reason_code"] | null,"received_at"?: string,"source": Database["public"]['Enums']["inquiry_source"],"status"?: Database["public"]['Enums']["inquiry_status"],"summary"?: string | null,"updated_at"?: string,"verdict_sent_at"?: string | null
                  }
                  Update: {
                    "alternative"?: Database["public"]['Enums']["alternative_kind"] | null,"analysis"?: Json | null,"answers"?: NonNullable<Json>,"consent_at"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: Database["public"]['Enums']["decision_author"] | null,"id"?: string,"is_active"?: boolean,"prospect_id"?: string,"reason"?: string | null,"reason_code"?: Database["public"]['Enums']["reason_code"] | null,"received_at"?: string,"source"?: Database["public"]['Enums']["inquiry_source"],"status"?: Database["public"]['Enums']["inquiry_status"],"summary"?: string | null,"updated_at"?: string,"verdict_sent_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "inquiries_prospect_id_fkey"
      columns: ["prospect_id"]
isOneToOne: false
      referencedRelation: "prospects"
      referencedColumns: ["id"]
    }
                  ]
                },"outbound_emails": {
                  Row: {
                    "attempts": number,"created_at": string,"error": string | null,"id": string,"idempotency_key": string,"inquiry_id": string | null,"kind": Database["public"]['Enums']["email_kind"],"prospect_id": string,"provider": string | null,"provider_message_id": string | null,"refusal_reason": Database["public"]['Enums']["email_refusal_reason"] | null,"sent_at": string | null,"status": Database["public"]['Enums']["email_status"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"created_at"?: string,"error"?: string | null,"id"?: string,"idempotency_key": string,"inquiry_id"?: string | null,"kind": Database["public"]['Enums']["email_kind"],"prospect_id": string,"provider"?: string | null,"provider_message_id"?: string | null,"refusal_reason"?: Database["public"]['Enums']["email_refusal_reason"] | null,"sent_at"?: string | null,"status"?: Database["public"]['Enums']["email_status"],"updated_at"?: string
                  }
                  Update: {
                    "attempts"?: number,"created_at"?: string,"error"?: string | null,"id"?: string,"idempotency_key"?: string,"inquiry_id"?: string | null,"kind"?: Database["public"]['Enums']["email_kind"],"prospect_id"?: string,"provider"?: string | null,"provider_message_id"?: string | null,"refusal_reason"?: Database["public"]['Enums']["email_refusal_reason"] | null,"sent_at"?: string | null,"status"?: Database["public"]['Enums']["email_status"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outbound_emails_inquiry_id_fkey"
      columns: ["inquiry_id"]
isOneToOne: false
      referencedRelation: "inquiries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "outbound_emails_prospect_id_fkey"
      columns: ["prospect_id"]
isOneToOne: false
      referencedRelation: "prospects"
      referencedColumns: ["id"]
    }
                  ]
                },"prospects": {
                  Row: {
                    "company": string | null,"created_at": string,"email": string,"id": string,"name": string | null,"role": string | null,"unsubscribed_at": string | null,"updated_at": string,"website": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "company"?: string | null,"created_at"?: string,"email": string,"id"?: string,"name"?: string | null,"role"?: string | null,"unsubscribed_at"?: string | null,"updated_at"?: string,"website"?: string | null
                  }
                  Update: {
                    "company"?: string | null,"created_at"?: string,"email"?: string,"id"?: string,"name"?: string | null,"role"?: string | null,"unsubscribed_at"?: string | null,"updated_at"?: string,"website"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"webhook_events": {
                  Row: {
                    "created_at": string,"error": string | null,"external_id": string,"headers": NonNullable<Json>,"id": string,"payload": Json | null,"processed_at": string | null,"raw_body": string,"received_at": string,"run_id": string | null,"source": Database["public"]['Enums']["webhook_source"],"status": Database["public"]['Enums']["webhook_status"],"trigger_event": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"error"?: string | null,"external_id": string,"headers"?: NonNullable<Json>,"id"?: string,"payload"?: Json | null,"processed_at"?: string | null,"raw_body": string,"received_at"?: string,"run_id"?: string | null,"source": Database["public"]['Enums']["webhook_source"],"status"?: Database["public"]['Enums']["webhook_status"],"trigger_event"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"error"?: string | null,"external_id"?: string,"headers"?: NonNullable<Json>,"id"?: string,"payload"?: Json | null,"processed_at"?: string | null,"raw_body"?: string,"received_at"?: string,"run_id"?: string | null,"source"?: Database["public"]['Enums']["webhook_source"],"status"?: Database["public"]['Enums']["webhook_status"],"trigger_event"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "ingest_booking_request":
{ Args: { "p_input": Json }; Returns: {
              "booking_id": string,"created": boolean,"inquiry_id": string,"inquiry_status": Database["public"]['Enums']["inquiry_status"],"prospect_id": string
            }[]
                           }
          }
          Enums: {
            "alternative_kind": "come_back_later"|"free_resources","attendance": "absent"|"relevant"|"not_relevant","booking_status": "pending"|"accepted"|"rejected"|"cancelled","decision_author": "rule"|"scout"|"consultant"|"default","email_kind": "booking_confirmed"|"booking_declined","email_refusal_reason": "no_consent"|"unsubscribed"|"placeholder_config","email_status": "pending"|"sent"|"refused"|"failed","inquiry_source": "routing_form"|"booking"|"direct_link","inquiry_status": "screened_out"|"pending"|"qualified"|"not_qualified"|"in_review"|"replaced","reason_code": "budget_below_minimum"|"individual"|"solo_freelancer"|"company_too_large"|"start_too_far"|"start_unknown"|"out_of_scope"|"unclear_need"|"other","webhook_source": "cal","webhook_status": "received"|"dispatched"|"ignored"|"failed"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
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
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "alternative_kind": ["come_back_later", "free_resources"],"attendance": ["absent", "relevant", "not_relevant"],"booking_status": ["pending", "accepted", "rejected", "cancelled"],"decision_author": ["rule", "scout", "consultant", "default"],"email_kind": ["booking_confirmed", "booking_declined"],"email_refusal_reason": ["no_consent", "unsubscribed", "placeholder_config"],"email_status": ["pending", "sent", "refused", "failed"],"inquiry_source": ["routing_form", "booking", "direct_link"],"inquiry_status": ["screened_out", "pending", "qualified", "not_qualified", "in_review", "replaced"],"reason_code": ["budget_below_minimum", "individual", "solo_freelancer", "company_too_large", "start_too_far", "start_unknown", "out_of_scope", "unclear_need", "other"],"webhook_source": ["cal"],"webhook_status": ["received", "dispatched", "ignored", "failed"]
          }
        }
} as const
