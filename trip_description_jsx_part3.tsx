        {/* Number of Travelers */}
        <Card style={{ marginTop: 12 }}>
          <SectionLabel text="Number of Travelers" required={true} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 }}>
            <Pressable
              onPress={() => patchDraft({ travelers: Math.max(1, draft.travelers - 1) })}
              disabled={draft.travelers <= 1}
              style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: draft.travelers <= 1 ? 'rgba(255,255,255,0.05)' : 'rgba(59,130,246,0.2)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' }}
            >
              <Ionicons name="remove" size={20} color={draft.travelers <= 1 ? '#64748b' : '#3B82F6'} />
            </Pressable>
            <SafeText style={{ color: '#F8FAFC', fontSize: 16, fontWeight: '600' }}>{draft.travelers}</SafeText>
            <Pressable
              onPress={() => patchDraft({ travelers: Math.min(MAX_TRAVELERS, draft.travelers + 1) })}
              disabled={draft.travelers >= MAX_TRAVELERS}
              style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: draft.travelers >= MAX_TRAVELERS ? 'rgba(255,255,255,0.05)' : 'rgba(59,130,246,0.2)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' }}
            >
              <Ionicons name="add" size={20} color={draft.travelers >= MAX_TRAVELERS ? '#64748b' : '#3B82F6'} />
            </Pressable>
            <SafeText style={{ color: 'rgba(226,232,240,0.6)', fontSize: 12, marginLeft: 8 }}>{travelerCountLabel}</SafeText>
          </View>
          {errors.travelers && <FieldError message={errors.travelers} />}
        </Card>

        {/* Trip Type */}
        <Card style={{ marginTop: 12 }}>
          <SectionLabel text="Trip Type" required={true} />
          <View style={{ flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            {TRIP_TYPES.map((t) => (
              <Chip
                key={t.key}
                label={t.label}
                active={draft.tripType === t.key}
                onPress={() => setTripType(t.key)}
              />
            ))}
          </View>
          {errors.tripType && <FieldError message={errors.tripType} />}
        </Card>

        {/* Required Services */}
        <Card style={{ marginTop: 12 }}>
          <SectionLabel text="Required Services" required={true} />
          <View style={{ flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            {TRIP_SERVICES.map((s) => (
              <Chip
                key={s.key}
                label={s.label}
                active={draft.services.includes(s.key)}
                onPress={() => toggleService(s.key)}
              />
            ))}
          </View>
          {draft.services.includes('other') && draft.otherServiceDetails && (
            <View style={{ marginTop: 8 }}>
              <SafeText style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11, marginBottom: 4 }}>Other service details:</SafeText>
              <TextInput
                style={[INPUT_STYLE, { minHeight: 80, textAlignVertical: 'top' }]}
                value={draft.otherServiceDetails}
                onChangeText={(t) => patchDraft({ otherServiceDetails: t })}
                placeholder="Describe other services needed"
                placeholderTextColor="#64748b"
                multiline
              />
            </View>
          )}
          {errors.services && <FieldError message={errors.services} />}
        </Card>