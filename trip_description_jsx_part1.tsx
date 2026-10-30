const travelerCountLabel = draft.travelers === 1 ? '1 traveler' : draft.travelers + ' travelers';

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.bottom}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 100 }}>
        <ProgressTracker steps={buildFlowSteps(FLOW_STEP_STATES.describe)} />

        <View style={{ marginBottom: 20 }}>
          <SafeText style={{ color: '#F8FAFC', fontSize: 20, fontWeight: '700', fontFamily: 'ShareTech_400Regular', marginBottom: 6 }}>
            Tell us about your trip
          </SafeText>
          <SafeText style={{ color: 'rgba(226,232,240,0.72)', fontSize: 13 }}>
            We'll match you with suitable operators based on your needs.
          </SafeText>
        </View>

        {/* Destination */}
        <Card>
          <SectionLabel text="Destination" required={true} />
          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
            <TextInput
              style={[INPUT_STYLE, { flex: 1 }]}
              value={searchText}
              onChangeText={setSearchText}
              placeholder="Enter destination"
              placeholderTextColor="#64748b"
              returnKeyType="search"
              onSubmitEditing={useFreeTextDestination}
            />
            <Pressable
              onPress={useFreeTextDestination}
              disabled={!searchText.trim()}
              style={{ backgroundColor: searching ? 'rgba(59,130,246,0.3)' : '#3B82F6', padding: 14, borderRadius: 12, alignItems: 'center', justifyContent: 'center', opacity: searching || searchText.trim() ? 1 : 0.5 }}
            >
              <SafeText style={{ color: '#FFF', fontSize: 12, fontWeight: '600' }}>Go</SafeText>
            </Pressable>
          </View>
          {searching && <ActivityIndicator size={20} color="#3B82F6" style={{ marginTop: 8 }} />}