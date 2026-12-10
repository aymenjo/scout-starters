
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "bookings": {
                  Row: {
                    "attendance": Database["public"]['Enums']["attendance"] | null,"attendance_recorded_at": string | null,"cal_uid": string,"closed_at": string | null,"closed_reason": Database["public"]['Enums']["booking_closed_reason"] | null,"closed_signaled_at": string | null,"created_at": string,"end_at": string,"followup_started_at": string | null,"ical_uid": string | null,"id": string,"inquiry_id": string,"meeting_url": string | null,"reminders_started_at": string | null,"rescheduled_from_id": string | null,"start_at": string,"status": Database["public"]['Enums']["booking_status"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attendance"?: Database["public"]['Enums']["attendance"] | null,"attendance_recorded_at"?: string | null,"cal_uid": string,"closed_at"?: string | null,"closed_reason"?: Database["public"]['Enums']["booking_closed_reason"] | null,"closed_signaled_at"?: string | null,"created_at"?: string,"end_at": string,"followup_started_at"?: string | null,"ical_uid"?: string | null,"id"?: string,"inquiry_id": string,"meeting_url"?: string | null,"reminders_started_at"?: string | null,"rescheduled_from_id"?: string | null,"start_at": string,"status"?: Database["public"]['Enums']["booking_status"],"updated_at"?: string
                  }
                  Update: {
                    "attendance"?: Database["public"]['Enums']["attendance"] | null,"attendance_recorded_at"?: string | null,"cal_uid"?: string,"closed_at"?: string | null,"closed_reason"?: Database["public"]['Enums']["booking_closed_reason"] | null,"closed_signaled_at"?: string | null,"created_at"?: string,"end_at"?: string,"followup_started_at"?: string | null,"ical_uid"?: string | null,"id"?: string,"inquiry_id"?: string,"meeting_url"?: string | null,"reminders_started_at"?: string | null,"rescheduled_from_id"?: string | null,"start_at"?: string,"status"?: Database["public"]['Enums']["booking_status"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "bookings_inquiry_id_fkey"
      columns: ["inquiry_id"]
isOneToOne: false
      referencedRelation: "inquiries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bookings_rescheduled_from_id_fkey"
      columns: ["rescheduled_from_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    }
                  ]
                },"briefs": {
                  Row: {
                    "booking_id": string,"company_notes": string | null,"company_url": string | null,"created_at": string,"error": string | null,"generator": string,"inquiry_id": string,"output": Json | null,"prepared_at": string,"questions": NonNullable<Json>,"summary_line": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "booking_id": string,"company_notes"?: string | null,"company_url"?: string | null,"created_at"?: string,"error"?: string | null,"generator": string,"inquiry_id": string,"output"?: Json | null,"prepared_at"?: string,"questions"?: NonNullable<Json>,"summary_line"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "booking_id"?: string,"company_notes"?: string | null,"company_url"?: string | null,"created_at"?: string,"error"?: string | null,"generator"?: string,"inquiry_id"?: string,"output"?: Json | null,"prepared_at"?: string,"questions"?: NonNullable<Json>,"summary_line"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "briefs_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: true
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "briefs_inquiry_id_fkey"
      columns: ["inquiry_id"]
isOneToOne: false
      referencedRelation: "inquiries"
      referencedColumns: ["id"]
    }
                  ]
                },"consultant_prompts": {
                  Row: {
                    "booking_id": string | null,"created_at": string,"due_at": string | null,"id": string,"inquiry_id": string | null,"kind": Database["public"]['Enums']["prompt_kind"],"message_id": number | null,"message_synced_at": string | null,"relaunch_at": string | null,"relaunch_message_id": number | null,"resolution": Database["public"]['Enums']["prompt_resolution"] | null,"resolved_at": string | null,"timer_started_at": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "booking_id"?: string | null,"created_at"?: string,"due_at"?: string | null,"id"?: string,"inquiry_id"?: string | null,"kind": Database["public"]['Enums']["prompt_kind"],"message_id"?: number | null,"message_synced_at"?: string | null,"relaunch_at"?: string | null,"relaunch_message_id"?: number | null,"resolution"?: Database["public"]['Enums']["prompt_resolution"] | null,"resolved_at"?: string | null,"timer_started_at"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "booking_id"?: string | null,"created_at"?: string,"due_at"?: string | null,"id"?: string,"inquiry_id"?: string | null,"kind"?: Database["public"]['Enums']["prompt_kind"],"message_id"?: number | null,"message_synced_at"?: string | null,"relaunch_at"?: string | null,"relaunch_message_id"?: number | null,"resolution"?: Database["public"]['Enums']["prompt_resolution"] | null,"resolved_at"?: string | null,"timer_started_at"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "consultant_prompts_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "consultant_prompts_inquiry_id_fkey"
      columns: ["inquiry_id"]
isOneToOne: false
      referencedRelation: "inquiries"
      referencedColumns: ["id"]
    }
                  ]
                },"inquiries": {
                  Row: {
                    "alternative": Database["public"]['Enums']["alternative_kind"] | null,"analysis": Json | null,"answers": NonNullable<Json>,"consent_at": string | null,"created_at": string,"decided_at": string | null,"decided_by": Database["public"]['Enums']["decision_author"] | null,"id": string,"is_active": boolean,"prospect_id": string,"reason": string | null,"reason_code": Database["public"]['Enums']["reason_code"] | null,"received_at": string,"replaced_by_id": string | null,"source": Database["public"]['Enums']["inquiry_source"],"status": Database["public"]['Enums']["inquiry_status"],"summary": string | null,"updated_at": string,"verdict_sent_at": string | null,"webhook_event_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "alternative"?: Database["public"]['Enums']["alternative_kind"] | null,"analysis"?: Json | null,"answers"?: NonNullable<Json>,"consent_at"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: Database["public"]['Enums']["decision_author"] | null,"id"?: string,"is_active"?: boolean,"prospect_id": string,"reason"?: string | null,"reason_code"?: Database["public"]['Enums']["reason_code"] | null,"received_at"?: string,"replaced_by_id"?: string | null,"source": Database["public"]['Enums']["inquiry_source"],"status"?: Database["public"]['Enums']["inquiry_status"],"summary"?: string | null,"updated_at"?: string,"verdict_sent_at"?: string | null,"webhook_event_id"?: string | null
                  }
                  Update: {
                    "alternative"?: Database["public"]['Enums']["alternative_kind"] | null,"analysis"?: Json | null,"answers"?: NonNullable<Json>,"consent_at"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: Database["public"]['Enums']["decision_author"] | null,"id"?: string,"is_active"?: boolean,"prospect_id"?: string,"reason"?: string | null,"reason_code"?: Database["public"]['Enums']["reason_code"] | null,"received_at"?: string,"replaced_by_id"?: string | null,"source"?: Database["public"]['Enums']["inquiry_source"],"status"?: Database["public"]['Enums']["inquiry_status"],"summary"?: string | null,"updated_at"?: string,"verdict_sent_at"?: string | null,"webhook_event_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "inquiries_prospect_id_fkey"
      columns: ["prospect_id"]
isOneToOne: false
      referencedRelation: "prospects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inquiries_replaced_by_id_fkey"
      columns: ["replaced_by_id"]
isOneToOne: false
      referencedRelation: "inquiries"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "inquiries_webhook_event_id_fkey"
      columns: ["webhook_event_id"]
isOneToOne: true
      referencedRelation: "webhook_events"
      referencedColumns: ["id"]
    }
                  ]
                },"outbound_emails": {
                  Row: {
                    "attempts": number,"booking_id": string | null,"created_at": string,"error": string | null,"id": string,"idempotency_key": string,"inquiry_id": string | null,"kind": Database["public"]['Enums']["email_kind"],"prospect_id": string | null,"provider": string | null,"provider_message_id": string | null,"recipient": Database["public"]['Enums']["email_recipient"],"refusal_reason": Database["public"]['Enums']["email_refusal_reason"] | null,"sent_at": string | null,"status": Database["public"]['Enums']["email_status"],"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"booking_id"?: string | null,"created_at"?: string,"error"?: string | null,"id"?: string,"idempotency_key": string,"inquiry_id"?: string | null,"kind": Database["public"]['Enums']["email_kind"],"prospect_id"?: string | null,"provider"?: string | null,"provider_message_id"?: string | null,"recipient"?: Database["public"]['Enums']["email_recipient"],"refusal_reason"?: Database["public"]['Enums']["email_refusal_reason"] | null,"sent_at"?: string | null,"status"?: Database["public"]['Enums']["email_status"],"updated_at"?: string
                  }
                  Update: {
                    "attempts"?: number,"booking_id"?: string | null,"created_at"?: string,"error"?: string | null,"id"?: string,"idempotency_key"?: string,"inquiry_id"?: string | null,"kind"?: Database["public"]['Enums']["email_kind"],"prospect_id"?: string | null,"provider"?: string | null,"provider_message_id"?: string | null,"recipient"?: Database["public"]['Enums']["email_recipient"],"refusal_reason"?: Database["public"]['Enums']["email_refusal_reason"] | null,"sent_at"?: string | null,"status"?: Database["public"]['Enums']["email_status"],"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outbound_emails_booking_id_fkey"
      columns: ["booking_id"]
isOneToOne: false
      referencedRelation: "bookings"
      referencedColumns: ["id"]
    },{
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
            "close_booking":
{ Args: { "p_cal_uid": string,"p_reason": Database["public"]['Enums']["booking_closed_reason"],"p_status"?: Database["public"]['Enums']["booking_status"] }; Returns: {
              "booking_id": string,"closed_reason": Database["public"]['Enums']["booking_closed_reason"],"inquiry_id": string,"newly_closed": boolean
            }[]
                           },
"ingest_booking_request":
{ Args: { "p_input": Json }; Returns: {
              "booking_id": string,"created": boolean,"inquiry_id": string,"inquiry_status": Database["public"]['Enums']["inquiry_status"],"mode": string,"prospect_id": string,"replaced_inquiry_id": string,"rescheduled_from_id": string
            }[]
                           },
"record_attendance":
{ Args: { "p_attendance": Database["public"]['Enums']["attendance"],"p_prompt_id": string }; Returns: {
              "attendance": Database["public"]['Enums']["attendance"],"booking_id": string,"inquiry_id": string,"outcome": string
            }[]
                           },
"record_screening":
{ Args: { "p_input": Json }; Returns: {
              "inquiry_id": string,"mode": string,"prospect_id": string
            }[]
                           },
"resolve_review":
{ Args: { "p_booking_id"?: string,"p_prompt_id": string,"p_resolution": Database["public"]['Enums']["prompt_resolution"] }; Returns: {
              "booking_id": string,"inquiry_id": string,"outcome": string,"resolution": Database["public"]['Enums']["prompt_resolution"]
            }[]
                           }
          }
          Enums: {
            "alternative_kind": "come_back_later"|"free_resources","attendance": "absent"|"relevant"|"not_relevant","booking_closed_reason": "cancelled"|"rescheduled"|"replaced"|"declined","booking_status": "pending"|"accepted"|"rejected"|"cancelled","decision_author": "rule"|"scout"|"consultant"|"default","email_kind": "booking_confirmed"|"booking_declined"|"review_pending"|"reminder_day_before"|"reminder_hour_before"|"screened_out"|"no_show"|"consultant_brief"|"weekly_recap","email_recipient": "prospect"|"consultant","email_refusal_reason": "no_consent"|"unsubscribed"|"placeholder_config","email_status": "pending"|"sent"|"refused"|"failed"|"rejected","inquiry_source": "routing_form"|"booking"|"direct_link","inquiry_status": "screened_out"|"pending"|"qualified"|"not_qualified"|"in_review"|"replaced","prompt_kind": "review"|"opt_out_notice"|"alert"|"attendance"|"brief_notice","prompt_resolution": "accepted"|"refused"|"default"|"cancelled","reason_code": "budget_below_minimum"|"individual"|"solo_freelancer"|"company_too_large"|"start_too_far"|"start_unknown"|"out_of_scope"|"unclear_need"|"other","webhook_source": "cal"|"telegram","webhook_status": "received"|"dispatched"|"ignored"|"failed"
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
            "alternative_kind": ["come_back_later", "free_resources"],"attendance": ["absent", "relevant", "not_relevant"],"booking_closed_reason": ["cancelled", "rescheduled", "replaced", "declined"],"booking_status": ["pending", "accepted", "rejected", "cancelled"],"decision_author": ["rule", "scout", "consultant", "default"],"email_kind": ["booking_confirmed", "booking_declined", "review_pending", "reminder_day_before", "reminder_hour_before", "screened_out", "no_show", "consultant_brief", "weekly_recap"],"email_recipient": ["prospect", "consultant"],"email_refusal_reason": ["no_consent", "unsubscribed", "placeholder_config"],"email_status": ["pending", "sent", "refused", "failed", "rejected"],"inquiry_source": ["routing_form", "booking", "direct_link"],"inquiry_status": ["screened_out", "pending", "qualified", "not_qualified", "in_review", "replaced"],"prompt_kind": ["review", "opt_out_notice", "alert", "attendance", "brief_notice"],"prompt_resolution": ["accepted", "refused", "default", "cancelled"],"reason_code": ["budget_below_minimum", "individual", "solo_freelancer", "company_too_large", "start_too_far", "start_unknown", "out_of_scope", "unclear_need", "other"],"webhook_source": ["cal", "telegram"],"webhook_status": ["received", "dispatched", "ignored", "failed"]
          }
        }
} as const
