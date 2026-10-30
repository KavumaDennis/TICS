          {searchResults.length > 0 && (
            <View style={{ marginTop: 8 }}>
              <SafeText style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11, marginBottom: 6 }}>Select a destination:</SafeText>
              {searchResults.map((r) => (
                <Pressable
                  key={r.name}
                  onPress={() => pickDestination(r)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }}
                >
                  <Ionicons name="location" size={16} color="#64748b" />
                  <SafeText style={{ color: '#F8FAFC', fontSize: 13 }}>{r.name}{r.country ? ', ' + r.country : ''}</SafeText>
                </Pressable>
              ))}
            </View>
          )}
          {draft.destination.name && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, paddingVertical: 8, backgroundColor: 'rgba(34,197,94,0.1)', borderRadius: 10 }}>
              <Ionicons name="checkmark" size={16} color="#22C55E" />
              <SafeText style={{ color: '#22C55E', fontSize: 12 }}>{draft.destination.name}{draft.destination.country ? ', ' + draft.destination.country : ''}</SafeText>
            </View>
          )}
          {errors.destination && <FieldError message={errors.destination} />}
        </Card>

        {/* Travel Dates */}
        <Card style={{ marginTop: 12 }}>
          <SectionLabel text="Travel Dates" required={true} />
          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
            <Pressable
              onPress={openDeparturePicker}
              style={{ flex: 1, ...INPUT_STYLE, minHeight: 52, justifyContent: 'center' }}
            >
              <SafeText style={{ color: '#F8FAFC', fontSize: 14 }}>{formatDateOnly(draft.departureDate) || 'Departure date'}</SafeText>
            </Pressable>
            <Pressable
              onPress={openReturnPicker}
              style={{ flex: 1, ...INPUT_STYLE, minHeight: 52, justifyContent: 'center' }}
            >
              <SafeText style={{ color: '#F8FAFC', fontSize: 14 }}>{formatDateOnly(draft.returnDate) || 'Return date (optional)'}</SafeText>
            </Pressable>
          </View>
          {Platform.OS !== 'android' && showDepPicker && (
            <DateTimePicker
              value={parseDateOnly(draft.departureDate) ?? new Date()}
              mode="date"
              minimumDate={todayOnly()}
              display="default"
              onChange={(_: any, date?: Date) => { if (date) patchDraft({ departureDate: toDateOnly(date) }); }}
              onCancel={() => setShowDepPicker(false)}
            />
          )}
          {Platform.OS !== 'android' && showRetPicker && (
            <DateTimePicker
              value={parseDateOnly(draft.returnDate) ?? parseDateOnly(draft.departureDate) ?? new Date()}
              mode="date"
              minimumDate={parseDateOnly(draft.departureDate) ?? todayOnly()}
              display="default"
              onChange={(_: any, date?: Date) => { if (date) patchDraft({ returnDate: toDateOnly(date) }); }}
              onCancel={() => setShowRetPicker(false)}
            />
          )}
          {errors.departureDate && <FieldError message={errors.departureDate} />}
          {errors.returnDate && <FieldError message={errors.returnDate} />}
        </Card>