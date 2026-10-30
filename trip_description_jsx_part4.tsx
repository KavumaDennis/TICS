        {/* Budget */}
        <Card style={{ marginTop: 12 }}>
          <SectionLabel text="Budget" required={false} />
          <SafeText style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11, marginBottom: 8 }}>Optional — leave blank to not filter by budget</SafeText>
          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 8 }}>
            <TextInput
              style={[INPUT_STYLE, { flex: 1 }]}
              value={budgetMinText}
              onChangeText={(t) => onBudgetChange(t, 'min')}
              keyboardType="numeric"
              placeholder="Min"
              placeholderTextColor="#64748b"
            />
            <TextInput
              style={[INPUT_STYLE, { flex: 1 }]}
              value={budgetMaxText}
              onChangeText={(t) => onBudgetChange(t, 'max')}
              keyboardType="numeric"
              placeholder="Max"
              placeholderTextColor="#64748b"
            />
          </View>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 6 }}>
            <SafeText style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11 }}>Currency:</SafeText>
            {CURRENCIES.map((curr) => (
              <Chip
                key={curr}
                label={curr}
                active={draft.currency === curr && currencyTouched}
                onPress={() => { patchDraft({ currency: curr }); require('@/src/store/tripRequestStore').useTripRequestStore.getState().touchCurrency(); }}
              />
            ))}
          </View>
          {errors.budget && <FieldError message={errors.budget} />}
        </Card>

        {/* Additional Information */}
        <Card style={{ marginTop: 12 }}>
          <SectionLabel text="Additional Information" required={false} />
          <SafeText style={{ color: 'rgba(226,232,240,0.6)', fontSize: 11, marginBottom: 8 }}>Any preferences or special requirements?</SafeText>
          <TextInput
            style={[INPUT_STYLE, { minHeight: 100, textAlignVertical: 'top' }]}
            value={draft.notes}
            onChangeText={(t) => patchDraft({ notes: t })}
            placeholder="e.g. need child seat, prefer morning pickup"
            placeholderTextColor="#64748b"
            multiline
          />
          <SafeText style={{ color: 'rgba(226,232,240,0.5)', fontSize: 10, marginTop: 4 }}>
            {draft.notes.length}/{NOTES_MAX_LENGTH} characters
          </SafeText>
          {errors.notes && <FieldError message={errors.notes} />}
        </Card>

        {/* Submit */}
        <Pressable
          onPress={handleSubmit}
          style={{
            backgroundColor: '#3B82F6',
            borderRadius: 14,
            paddingVertical: 18,
            alignItems: 'center',
            marginTop: 20,
          }}
        >
          <SafeText style={{ color: '#FFF', fontSize: 16, fontWeight: '700' }}>
            Find Matching Operators
          </SafeText>
        </Pressable>
      </ScrollView>
      <PersistentTabBar />
    </KeyboardAvoidingView>
  );
};